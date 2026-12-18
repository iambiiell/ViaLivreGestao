import React, { useState, useEffect, useMemo } from 'react';
import { 
  LayoutDashboard, 
  PlayCircle, 
  Timer, 
  ClipboardCheck, 
  Menu, 
  Bus, 
  MapPin, 
  Clock, 
  AlertTriangle, 
  CheckCircle2, 
  X, 
  ChevronRight, 
  Sparkles, 
  RefreshCw, 
  Sun, 
  Moon, 
  Monitor, 
  Bell, 
  Fuel, 
  Users, 
  Calendar, 
  Check, 
  Map, 
  ShieldAlert, 
  Compass, 
  ArrowRight, 
  LogOut, 
  Smartphone, 
  Plus, 
  Send, 
  Wrench, 
  Camera, 
  FileText,
  Search,
  Wifi,
  BatteryCharging,
  Maximize2,
  Minimize2,
  KeyRound,
  DollarSign,
  Palette,
  SlidersHorizontal,
  Settings,
  Building2,
  UsersRound,
  BarChart,
  Ticket,
  Headphones,
  Briefcase,
  HelpCircle,
  CreditCard,
  Edit3,
  Activity,
  ShieldCheck,
  Settings2,
  BusFront,
  ArrowLeft,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Star,
  Trash2,
  RotateCcw,
  Lock
} from 'lucide-react';
import { motion, Reorder, AnimatePresence } from 'framer-motion';
import { 
  Trip, 
  Vehicle, 
  BusRoute, 
  Notice, 
  AppNotification, 
  Inspection, 
  IssueReport, 
  User, 
  SystemSettings, 
  Subscription,
  ViewState,
  RoleConfig
} from '../types';
import { formatDate } from '../utils/dateFormatter';
import { db } from '../services/database';
import { NotificationService } from '../services/NotificationService';
import { matchesNormalizedSearch, buildSearchText } from '../utils/search';
import { SearchableSelect } from './SearchableSelect';
import { SubscriptionExpirationAlert } from './SubscriptionExpirationAlert';
import { ThemeDesignModal } from './ThemeDesignModal';
import { startMobileGuidedTour, isTourCompleted } from '../services/guidedTour';
import { toNum, formatFixed } from '../utils/number';
import { isBlank } from '../utils/validation';

export type MobileTab = 'dashboard' | 'operations' | 'timetracking' | 'inspection';
export type MobileSubView = 'none' | 'occurrences' | 'routes' | 'notices' | 'notifications' | 'new-trip' | 'new-occurrence' | 'ticket-scanner';

export interface MobileSystemViewProps {
  currentUser: User | null;
  trips: Trip[];
  vehicles: Vehicle[];
  routes: BusRoute[];
  notices: Notice[];
  notifications: AppNotification[];
  inspections: Inspection[];
  reports: IssueReport[];
  systemSettings: SystemSettings;
  onUpdateSettings?: (settings: any) => void;
  companies?: any[];
  users?: User[];
  onSelectFullView?: (view: ViewState | string) => void;
  renderFullView?: (view: ViewState | string) => React.ReactNode;
  themeMode: 'light' | 'dark';
  onToggleTheme: () => void;
  onChangeThemeMode?: (mode: 'light' | 'dark') => void;
  onLogout: () => void;
  onSwitchToDesktop: () => void;
  onUpdateTrip?: (tripId: string, updates: Partial<Trip>) => Promise<any>;
  onAddTrip?: (trip: Partial<Trip>) => Promise<any>;
  onAddInspection?: (inspection: Partial<Inspection>) => Promise<any>;
  onAddReport?: (report: Partial<IssueReport>) => Promise<any>;
  addToast: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
  subscription?: Subscription | null;
  onForceBackup?: () => Promise<void>;
  isEmbedded?: boolean;
  isClockedIn?: boolean | null;
  roleConfigs?: RoleConfig[];
  currentView?: ViewState | string;
}

export const MobileSystemView: React.FC<MobileSystemViewProps> = ({
  currentUser,
  trips = [],
  vehicles = [],
  routes = [],
  notices = [],
  notifications = [],
  inspections = [],
  reports = [],
  systemSettings,
  onUpdateSettings,
  companies = [],
  users = [],
  onSelectFullView,
  renderFullView,
  themeMode,
  onToggleTheme,
  onChangeThemeMode,
  onLogout,
  onSwitchToDesktop,
  onUpdateTrip,
  onAddTrip,
  onAddInspection,
  onAddReport,
  addToast,
  subscription,
  onForceBackup,
  isEmbedded = false,
  isClockedIn = null,
  roleConfigs = [],
  currentView
}) => {
  const userRole = (currentUser?.role || '').toUpperCase();
  const userJob = (currentUser?.job_title || '').toUpperCase();
  const isMasterEmail = currentUser?.email === 'suporte@vialivre.com.br' || currentUser?.email === 'consorcio.imperial.ltda@gmail.com' || currentUser?.email === 'via.nicolau.sa@gmail.com';
  const isFullAdmin = userRole === 'ADMIN' || currentUser?.is_full_admin || userJob.includes('ADMINISTRADOR') || userJob.includes('ADMIN') || isMasterEmail;

  // Navigation State - defaults to timetracking for collaborators before clock-in
  const [activeTab, setActiveTab] = useState<MobileTab>(() => {
    if (!isFullAdmin && isClockedIn === false) return 'timetracking';
    return 'dashboard';
  });
  const [activeSubView, setActiveSubView] = useState<MobileSubView>('none');
  const [isHamburgerOpen, setIsHamburgerOpen] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [isEditingShortcuts, setIsEditingShortcuts] = useState(false);
  const [showWelcomeTourBanner, setShowWelcomeTourBanner] = useState<boolean>(() => {
    try {
      return !isTourCompleted('mobile_welcome');
    } catch {
      return false;
    }
  });
  const [shortcutCategoryFilter, setShortcutCategoryFilter] = useState<string>('Todas');

  // Status Bar live clock
  const [currentTime, setCurrentTime] = useState<string>(() => {
    const d = new Date();
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  });

  const [currentSecondsTime, setCurrentSecondsTime] = useState<string>(() => {
    const d = new Date();
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  });

  useEffect(() => {
    const timer = setInterval(() => {
      const d = new Date();
      setCurrentTime(d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
      setCurrentSecondsTime(d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Today Date
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  // Filter trips for today
  const todayTrips = useMemo(() => {
    return trips.filter(t => !t.trip_date || t.trip_date === todayStr);
  }, [trips, todayStr]);

  // Real KPIs synchronized with Supabase database (trips & vehicles)
  const realPunctuality = useMemo(() => {
    const list = trips.filter(t => t.status !== 'Cancelada');
    if (list.length === 0) return '100%';
    const onTime = list.filter(t => t.status !== 'Atrasada').length;
    const pct = (onTime / list.length) * 100;
    return `${pct % 1 === 0 ? formatFixed(pct, 0) : formatFixed(pct, 1)}%`;
  }, [trips]);

  const realPunctualitySubtitle = useMemo(() => {
    const list = trips.filter(t => t.status !== 'Cancelada');
    if (list.length === 0) return 'Sem viagens';
    const delayed = list.filter(t => t.status === 'Atrasada').length;
    if (delayed === 0) return '100% no horário';
    return `${delayed} ${delayed === 1 ? 'atrasada' : 'atrasadas'}`;
  }, [trips]);

  const realPassengersCount = useMemo(() => {
    const list = todayTrips.length > 0 ? todayTrips : trips;
    return list.reduce((total, t) => {
      let tripCount = 0;
      if (t.final_turnstile !== undefined && t.initial_turnstile !== undefined && t.final_turnstile >= t.initial_turnstile) {
        tripCount = t.final_turnstile - t.initial_turnstile;
      } else if (t.final_turnstile) {
        tripCount = t.final_turnstile;
      } else if (t.occupied_seats) {
        tripCount = t.occupied_seats;
      } else if (t.passengers && typeof t.passengers === 'object') {
        tripCount = Object.values(t.passengers).reduce((sub, p: any) => {
          return sub + (Number(p?.pagantes || 0) + Number(p?.vale_transporte || 0) + Number(p?.imp_card || 0) + Number(p?.gratuitos || 0));
        }, 0);
      }
      return total + (Number(tripCount) || 0);
    }, 0);
  }, [todayTrips, trips]);

  const realActiveFleetCount = useMemo(() => {
    const active = vehicles.filter(v => v.status === 'ATIVO');
    return active.length;
  }, [vehicles]);

  // Selected Active Trip
  const [selectedTripId, setSelectedTripId] = useState<string>('');

  useEffect(() => {
    if (todayTrips.length > 0 && !selectedTripId) {
      const active = todayTrips.find(t => t.status === 'Em Rota' || t.status === 'Em Andamento') || todayTrips[0];
      setSelectedTripId(active.id);
    }
  }, [todayTrips, selectedTripId]);

  const activeTrip = useMemo(() => {
    return trips.find(t => t.id === selectedTripId) || todayTrips[0] || null;
  }, [trips, todayTrips, selectedTripId]);

  // Operation Tab: Catraca e Odômetro
  const [passengerCount, setPassengerCount] = useState<number>(0);
  const [odometerValue, setOdometerValue] = useState<number>(0);
  const [fuelSelection, setFuelSelection] = useState<'RESERVA' | '1/4' | '1/2' | '3/4' | 'CHEIO'>('1/2');

  useEffect(() => {
    if (activeTrip) {
      setPassengerCount(activeTrip.final_turnstile || activeTrip.initial_turnstile || 0);
      setOdometerValue(activeTrip.final_odometer || activeTrip.initial_odometer || 0);
      setFuelSelection(activeTrip.fuel_level || '1/2');
    }
  }, [activeTrip]);

  // Time Tracking State
  const [timeTrackingHistory, setTimeTrackingHistory] = useState<Array<{ id: string; type: string; time: string; location: string }>>([
    { id: '1', type: 'Entrada no Turno', time: '06:00', location: 'Garagem Central' },
    { id: '2', type: 'Saída Almoço', time: '11:30', location: 'Terminal Rodoviário' },
    { id: '3', type: 'Retorno Almoço', time: '12:30', location: 'Terminal Rodoviário' }
  ]);
  const [selectedPontoType, setSelectedPontoType] = useState<string>('Entrada');
  const [pontoSubmitting, setPontoSubmitting] = useState(false);

  // Inspection Checklist State
  const [inspectionVehicle, setInspectionVehicle] = useState<string>('');
  const [inspectionOdometer, setInspectionOdometer] = useState<string>('145200');
  const [checklistItems, setChecklistItems] = useState<{ [key: string]: 'OK' | 'ATENCAO' | 'AVARIA' }>({
    pneus: 'OK',
    freios: 'OK',
    luzes: 'OK',
    limpeza: 'OK',
    oleo: 'OK',
    extintor: 'OK'
  });
  const [inspectionNotes, setInspectionNotes] = useState('');
  const [inspectionSaving, setInspectionSaving] = useState(false);
  const [inspectionErrors, setInspectionErrors] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (vehicles.length > 0 && !inspectionVehicle) {
      setInspectionVehicle(vehicles[0].plate || vehicles[0].id);
    }
  }, [vehicles, inspectionVehicle]);

  // Occurrence State
  const [occCategory, setOccCategory] = useState<'MECANICA' | 'TRANSITO' | 'PASSAGEIRO' | 'LIMPEZA' | 'OUTROS'>('TRANSITO');
  const [occSeverity, setOccSeverity] = useState<'BAIXA' | 'MEDIA' | 'ALTA'>('MEDIA');
  const [occDescription, setOccDescription] = useState('');
  const [occSaving, setOccSaving] = useState(false);
  const [occError, setOccError] = useState(false);

  // New Trip modal state
  const [newTripRoute, setNewTripRoute] = useState('');
  const [newTripBus, setNewTripBus] = useState('');
  const [newTripTime, setNewTripTime] = useState('08:00');
  const [newTripDirection, setNewTripDirection] = useState<'IDA' | 'VOLTA'>('IDA');
  const [tripErrors, setTripErrors] = useState<Set<string>>(new Set());

  // Search filter in routes
  const [routeSearch, setRouteSearch] = useState('');

  // Unread Notifications Count
  const unreadNotifs = useMemo(() => {
    return notifications.filter(n => !n.is_read);
  }, [notifications]);

  // Full View & Drawer Search State
  const [activeFullView, setActiveFullView] = useState<string | null>(null);
  const [tabsSearchQuery, setTabsSearchQuery] = useState('');
  const [shortcutSearchQuery, setShortcutSearchQuery] = useState('');
  const [activeTabCategory, setActiveTabCategory] = useState<string>('TODAS');

  // Permissions & Role Evaluation
  const userRoleConfig = useMemo(() => {
    if (!roleConfigs || roleConfigs.length === 0) return null;
    const targetJob = (currentUser?.job_title || currentUser?.role || '').toUpperCase();
    return roleConfigs.find(rc => rc.name?.toUpperCase() === targetJob) || null;
  }, [roleConfigs, currentUser]);

  const assignedPerms = useMemo(() => {
    const perms = new Set<string>();
    if (currentUser?.permissions && Array.isArray(currentUser.permissions)) {
      currentUser.permissions.forEach(p => perms.add(p));
    }
    if (userRoleConfig?.permissions && Array.isArray(userRoleConfig.permissions)) {
      userRoleConfig.permissions.forEach(p => perms.add(p));
    }
    // Dual role rule: if user is urban driver and has a trip with no conductor, auto-grant conductor & operation-center
    const isUrbanDriver = userRole === 'DRIVER' || userJob.includes('MOTORISTA URBANO') || userRole === 'URBANO' || userJob.includes('URBANO');
    const hasTripWithoutConductor = isUrbanDriver && (
      trips.length === 0 ||
      trips.some(t => {
        const isMy = (t.driver_id && t.driver_id === currentUser?.id) || Boolean(t.driver_name && currentUser?.name && matchesNormalizedSearch(currentUser.name, t.driver_name));
        const hasNoConductor = !t.conductor_id || !t.conductor_name || t.conductor_name === 'Não atribuído' || t.conductor_name === 'Nenhum' || !t.conductor_name.trim();
        return isMy && hasNoConductor;
      })
    );
    if (hasTripWithoutConductor) {
      perms.add('conductor');
      perms.add('operation-center');
    }
    return perms;
  }, [currentUser, userRoleConfig, userRole, userJob, trips]);

  const isTabAllowed = (tabId: string): boolean => {
    if (tabId === 'about' || tabId === 'guided-tour') return true;
    if (isFullAdmin) return true;
    if (tabId === 'timetracking' || tabId === 'time-tracking') return true;
    if (tabId === 'dashboard') {
      return assignedPerms.has('dashboard');
    }
    if (tabId === 'operations' || tabId === 'operation-center') {
      return assignedPerms.has('operation-center') || assignedPerms.has('operations') || assignedPerms.has('driver-urban') || assignedPerms.has('driver-road') || assignedPerms.has('conductor');
    }
    if (tabId === 'inspection' || tabId === 'inspections') {
      return assignedPerms.has('inspections') || assignedPerms.has('inspection');
    }
    if (tabId === 'occurrences' || tabId === 'observations') {
      return assignedPerms.has('observations') || assignedPerms.has('occurrences');
    }
    if (tabId === 'new-trip') {
      return assignedPerms.has('schedule') || assignedPerms.has('operation-center');
    }
    return assignedPerms.has(tabId);
  };

  const isFiscal = userRole === 'FISCAL' || userJob.includes('FISCAL');
  const isDriverOrConductor = userRole === 'DRIVER' || userRole === 'CONDUCTOR' || userJob.includes('MOTORISTA') || userJob.includes('COBRADOR') || userRole === 'URBANO' || userRole === 'RODOVIARIO';
  const isMechanic = userRole === 'MECHANIC' || userJob.includes('MECANICO') || userJob.includes('MECÂNICO');
  const isRH = userRole === 'RH' || userJob.includes('RECURSOS HUMANOS');
  const isTicketAgent = userRole === 'TICKET_AGENT' || userJob.includes('GUICHE') || userJob.includes('BILHETE');
  const isDispatcher = userRole === 'DESPACHANTE' || userJob.includes('DESPACHANTE');

  const handleOpenFullView = (viewId: string) => {
    if (!isFullAdmin && isClockedIn === false && viewId !== 'time-tracking' && viewId !== 'about') {
      addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
      setActiveTab('timetracking');
      setActiveFullView(null);
      setIsHamburgerOpen(false);
      return;
    }
    setIsHamburgerOpen(false);
    setActiveFullView(viewId);
    if (onSelectFullView) {
      onSelectFullView(viewId);
    }
  };

  // Definition of ALL available system tabs with strict role permissions
  const allAvailableTabs = useMemo(() => {
    const list = [
      {
        id: 'dashboard',
        label: 'Início / Painel Geral',
        category: 'Operação',
        description: 'Métricas gerais e status da frota',
        icon: LayoutDashboard,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { setActiveTab('dashboard'); setActiveSubView('none'); setActiveFullView(null); setIsHamburgerOpen(false); },
        allowed: true
      },
      {
        id: 'operations',
        label: 'Centro Operacional',
        category: 'Operação',
        description: 'Viagens em andamento, catraca e odômetro',
        icon: Bus,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { handleOpenFullView('operation-center'); },
        allowed: true
      },
      {
        id: 'timetracking',
        label: 'Ponto Eletrônico',
        category: 'Operação',
        description: 'Registro biométrico oficial com GPS',
        icon: Timer,
        color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/20',
        action: () => { handleOpenFullView('time-tracking'); },
        allowed: true
      },
      {
        id: 'inspection',
        label: 'Vistoria & Checklist',
        category: 'Operação',
        description: 'Inspeção 360° pré-viagem do veículo',
        icon: ClipboardCheck,
        color: 'text-blue-600 dark:text-blue-400 bg-blue-500/20',
        action: () => { handleOpenFullView('inspections'); },
        allowed: true
      },
      {
        id: 'occurrences',
        label: 'Diário de Ocorrências',
        category: 'Operação',
        description: 'Relato de pane, trânsito ou emergência',
        icon: AlertTriangle,
        color: 'text-red-600 dark:text-red-400 bg-red-500/20',
        action: () => { handleOpenFullView('observations'); },
        allowed: true
      },
      {
        id: 'routes',
        label: 'Linhas & Itinerários',
        category: 'Operação',
        description: 'Consulta, horários e cadastro de novas rotas e itinerários',
        icon: Map,
        color: 'text-purple-600 dark:text-purple-400 bg-purple-500/20',
        action: () => { handleOpenFullView('routes'); },
        allowed: true
      },
      {
        id: 'new-trip',
        label: 'Iniciar Nova Partida',
        category: 'Operação',
        description: 'Criar viagem rápida na escala de hoje',
        icon: Plus,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { setActiveSubView('new-trip'); setActiveFullView(null); setIsHamburgerOpen(false); },
        allowed: true
      },
      {
        id: 'shifts',
        label: 'Escala de Motoristas',
        category: 'Operação',
        description: 'Plantões, folgas e escalas de trabalho',
        icon: Calendar,
        color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/20',
        action: () => { handleOpenFullView('shifts'); },
        allowed: true
      },
      {
        id: 'notices',
        label: 'Mural de Avisos',
        category: 'Comunicação',
        description: 'Comunicados oficiais e criação de avisos da direção',
        icon: Bell,
        color: 'text-amber-600 dark:text-amber-400 bg-amber-500/20',
        action: () => { handleOpenFullView('notices'); },
        allowed: true
      },
      {
        id: 'monitoring',
        label: 'Monitoramento em Tempo Real',
        category: 'Operação',
        description: 'Rastreamento de frota e telemetria GPS',
        icon: Activity,
        color: 'text-sky-600 dark:text-sky-400 bg-sky-500/20',
        action: () => { handleOpenFullView('monitoring'); },
        allowed: true
      },
      {
        id: 'schedule',
        label: 'Escala de Viagens',
        category: 'Operação',
        description: 'Grade de partidas e escalas da equipe',
        icon: Calendar,
        color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/20',
        action: () => { handleOpenFullView('schedule'); },
        allowed: true
      },
      {
        id: 'vehicles',
        label: 'Frota de Ônibus',
        category: 'Frota',
        description: 'Cadastro e status dos carros e modelos',
        icon: BusFront,
        color: 'text-blue-600 dark:text-blue-400 bg-blue-500/20',
        action: () => { handleOpenFullView('vehicles'); },
        allowed: true
      },
      {
        id: 'maintenance',
        label: 'Oficina & Manutenção',
        category: 'Frota',
        description: 'Ordens de serviço e revisões preventivas',
        icon: Wrench,
        color: 'text-orange-600 dark:text-orange-400 bg-orange-500/20',
        action: () => { handleOpenFullView('maintenance'); },
        allowed: true
      },
      {
        id: 'traffic-violations',
        label: 'Multas de Trânsito',
        category: 'Frota',
        description: 'Infrações e pontuação de condutores',
        icon: AlertTriangle,
        color: 'text-amber-600 dark:text-amber-400 bg-amber-500/20',
        action: () => { handleOpenFullView('traffic-violations'); },
        allowed: true
      },
      {
        id: 'drivers',
        label: 'Colaboradores',
        category: 'RH & Pessoal',
        description: 'Motoristas, cobradores e fiscais',
        icon: UsersRound,
        color: 'text-teal-600 dark:text-teal-400 bg-teal-500/20',
        action: () => { handleOpenFullView('drivers'); },
        allowed: true
      },
      {
        id: 'sac',
        label: 'Vale Transporte (SAC)',
        category: 'Atendimento',
        description: 'Recargas, cartões e atendimento',
        icon: Headphones,
        color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/20',
        action: () => { handleOpenFullView('sac'); },
        allowed: true
      },
      {
        id: 'reports-view',
        label: 'Relatórios Operacionais',
        category: 'Gestão',
        description: 'Gráficos de arrecadação, pontualidade e km',
        icon: BarChart,
        color: 'text-cyan-600 dark:text-cyan-400 bg-cyan-500/20',
        action: () => { handleOpenFullView('reports-view'); },
        allowed: true
      },
      {
        id: 'ticketing',
        label: 'Guichê de Vendas',
        category: 'Vendas',
        description: 'Emissão de passagens e bilhetes com QR Code',
        icon: Ticket,
        color: 'text-amber-600 dark:text-amber-400 bg-amber-500/20',
        action: () => { handleOpenFullView('ticketing'); },
        allowed: true
      },
      {
        id: 'payroll',
        label: 'Holerites (RH)',
        category: 'RH & Pessoal',
        description: 'Folha de pagamento e demonstrativos',
        icon: DollarSign,
        color: 'text-green-600 dark:text-green-400 bg-green-500/20',
        action: () => { handleOpenFullView('payroll'); },
        allowed: true
      },
      {
        id: 'dispatcher',
        label: 'Despachante Operacional',
        category: 'Operação',
        description: 'Liberação de carros e controle de tráfego',
        icon: ShieldCheck,
        color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/20',
        action: () => { handleOpenFullView('dispatcher'); },
        allowed: true
      },
      {
        id: 'bus-stations',
        label: 'Rodoviárias & Terminais',
        category: 'Operação',
        description: 'Gestão de plataformas e terminais',
        icon: Building2,
        color: 'text-slate-600 dark:text-zinc-400 bg-slate-500/20',
        action: () => { handleOpenFullView('bus-stations'); },
        allowed: true
      },
      {
        id: 'companies',
        label: 'Empresas & Consórcios',
        category: 'Gestão',
        description: 'Operadoras e dados cadastrais',
        icon: Building2,
        color: 'text-slate-600 dark:text-zinc-400 bg-slate-500/20',
        action: () => { handleOpenFullView('companies'); },
        allowed: true
      },
      {
        id: 'cities',
        label: 'Municípios Atendidos',
        category: 'Gestão',
        description: 'Cidades integradas e linhas intermunicipais',
        icon: MapPin,
        color: 'text-rose-600 dark:text-rose-400 bg-rose-500/20',
        action: () => { handleOpenFullView('cities'); },
        allowed: true
      },
      {
        id: 'ticketing-config',
        label: 'Gestão de Guichê',
        category: 'Vendas',
        description: 'Configuração de balcões e impressoras térmicas',
        icon: Settings2,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { handleOpenFullView('ticketing-config'); },
        allowed: true
      },
      {
        id: 'recruitment',
        label: 'Recrutamento (RH)',
        category: 'RH & Pessoal',
        description: 'Seleção de candidatos e motoristas',
        icon: Briefcase,
        color: 'text-teal-600 dark:text-teal-400 bg-teal-500/20',
        action: () => { handleOpenFullView('recruitment'); },
        allowed: true
      },
      {
        id: 'work-with-us',
        label: 'Trabalhe Conosco',
        category: 'RH & Pessoal',
        description: 'Envio e triagem de currículos',
        icon: Briefcase,
        color: 'text-blue-600 dark:text-blue-400 bg-blue-500/20',
        action: () => { handleOpenFullView('work-with-us'); },
        allowed: true
      },
      {
        id: 'management',
        label: 'Gestão Global',
        category: 'Gestão',
        description: 'Visão executiva e controle geral',
        icon: Briefcase,
        color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/20',
        action: () => { handleOpenFullView('management'); },
        allowed: true
      },
      {
        id: 'skins',
        label: 'Repositório de Skins',
        category: 'Frota',
        description: 'Pinturas personalizadas dos ônibus',
        icon: Bus,
        color: 'text-amber-600 dark:text-amber-400 bg-amber-500/20',
        action: () => { handleOpenFullView('skins'); },
        allowed: true
      },
      {
        id: 'users',
        label: 'Controle de Acessos',
        category: 'Segurança',
        description: 'Permissões e cadastro de usuários do sistema',
        icon: KeyRound,
        color: 'text-blue-600 dark:text-blue-400 bg-blue-500/20',
        action: () => { handleOpenFullView('users'); },
        allowed: true
      },
      {
        id: 'system-config',
        label: 'Configurações do Sistema',
        category: 'Sistema',
        description: 'Identidade visual, backups e ajustes gerais',
        icon: Settings,
        color: 'text-slate-600 dark:text-zinc-400 bg-slate-500/20',
        action: () => { handleOpenFullView('system-config'); },
        allowed: true
      },
      {
        id: 'my-subscription',
        label: 'Minha Assinatura',
        category: 'Sistema',
        description: 'Licenças ativas, chaves e faturamento',
        icon: CreditCard,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { handleOpenFullView('my-subscription'); },
        allowed: true
      },
      {
        id: 'subscriptions',
        label: 'Assinaturas (Master)',
        category: 'Sistema',
        description: 'Gestão de licenças de todas as empresas',
        icon: ShieldAlert,
        color: 'text-red-600 dark:text-red-400 bg-red-500/20',
        action: () => { handleOpenFullView('subscriptions'); },
        allowed: true
      },
      {
        id: 'notifications',
        label: 'Alertas e Avisos',
        category: 'Comunicação',
        description: 'Central de mensagens e notificações',
        icon: Bell,
        color: 'text-rose-600 dark:text-rose-400 bg-rose-500/20',
        action: () => { setActiveSubView('notifications'); setActiveFullView(null); setIsHamburgerOpen(false); },
        allowed: true
      },
      {
        id: 'guided-tour',
        label: 'Tours Guiados',
        category: 'Ajuda',
        description: 'Treinamento interativo passo a passo',
        icon: Sparkles,
        color: 'text-yellow-600 dark:text-yellow-400 bg-yellow-400/20',
        action: () => { handleOpenFullView('guided-tour'); },
        allowed: true
      },
      {
        id: 'about',
        label: 'Sobre o Sistema',
        category: 'Ajuda',
        description: 'Versão, suporte e documentação',
        icon: HelpCircle,
        color: 'text-slate-600 dark:text-zinc-400 bg-slate-500/20',
        action: () => { handleOpenFullView('about'); },
        allowed: true
      }
    ];

    return list
      .map(item => ({
        ...item,
        allowed: isTabAllowed(item.id)
      }))
      .filter(item => item.allowed)
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [currentUser, userRoleConfig, assignedPerms, isFullAdmin, isMasterEmail, trips, onSelectFullView]);

  // Auto-redirect if dashboard is active but not allowed for role or if employee is not clocked in yet
  useEffect(() => {
    if (!isFullAdmin && isClockedIn === false) {
      if (activeTab !== 'timetracking') {
        setActiveTab('timetracking');
        setActiveFullView(null);
      }
      return;
    }

    if (allAvailableTabs.length > 0) {
      const hasDashboard = allAvailableTabs.some(t => t.id === 'dashboard');
      if (!isFullAdmin && !hasDashboard && activeTab === 'dashboard' && !activeFullView) {
        const firstTab = allAvailableTabs[0];
        if (firstTab) {
          if (firstTab.id === 'operations') setActiveTab('operations');
          else if (firstTab.id === 'inspection') setActiveTab('inspection');
          else if (firstTab.id === 'timetracking') setActiveTab('timetracking');
          else handleOpenFullView(firstTab.id);
        }
      }
    }
  }, [allAvailableTabs, activeTab, activeFullView, isFullAdmin, isClockedIn]);

  // User Customizable Quick Shortcuts State
  const defaultShortcuts = useMemo(() => {
    if (isDriverOrConductor) {
      return ['operations', 'timetracking', 'inspection', 'occurrences', 'routes', 'new-trip', 'notices'];
    }
    if (isFiscal) {
      return ['operations', 'timetracking', 'inspection', 'new-trip', 'schedule', 'monitoring', 'routes', 'notices'];
    }
    if (isMechanic) {
      return ['inspection', 'maintenance', 'vehicles', 'timetracking', 'notices', 'occurrences'];
    }
    if (isRH) {
      return ['dashboard', 'payroll', 'drivers', 'recruitment', 'timetracking', 'notices'];
    }
    return ['operations', 'timetracking', 'inspection', 'occurrences', 'routes', 'new-trip', 'notices'];
  }, [isDriverOrConductor, isFiscal, isMechanic, isRH]);

  const storageKey = `vialivre_mobile_custom_shortcuts_${currentUser?.id || 'default'}`;

  const [customShortcutIds, setCustomShortcutIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey) || localStorage.getItem('vialivre_mobile_custom_shortcuts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return defaultShortcuts;
  });

  const activeShortcuts = useMemo(() => {
    return customShortcutIds
      .map(id => allAvailableTabs.find(tab => tab.id === id))
      .filter(Boolean) as typeof allAvailableTabs;
  }, [customShortcutIds, allAvailableTabs]);

  // Cadastros do Sistema (Cards na Horizontal)
  const systemRegistrationCards = useMemo(() => [
    {
      id: 'routes',
      title: 'Linhas & Rotas',
      subtitle: 'Itinerários, seções e tarifas',
      count: `${routes.length} linhas`,
      icon: Map,
      color: 'bg-purple-500/20 text-purple-600 dark:text-purple-400',
      actionText: '+ Cadastrar Rota',
      onOpen: () => handleOpenFullView('routes')
    },
    {
      id: 'fleet',
      title: 'Frota & Veículos',
      subtitle: 'Ônibus, modelos e manutenção',
      count: `${vehicles.length} veículos`,
      icon: Bus,
      color: 'bg-blue-500/20 text-blue-600 dark:text-blue-400',
      actionText: '+ Novo Ônibus',
      onOpen: () => handleOpenFullView('fleet')
    },
    {
      id: 'drivers',
      title: 'Motoristas & Equipe',
      subtitle: 'Colaboradores, CNH e escalas',
      count: `${(users || []).filter(u => u.role === 'DRIVER').length || '14'} motoristas`,
      icon: UsersRound,
      color: 'bg-teal-500/20 text-teal-600 dark:text-teal-400',
      actionText: '+ Cadastrar Motorista',
      onOpen: () => handleOpenFullView('drivers')
    },
    {
      id: 'companies',
      title: 'Empresas Concessionárias',
      subtitle: 'Operadoras e dados cadastrais',
      count: `${(companies || []).length} empresas`,
      icon: Building2,
      color: 'bg-amber-500/20 text-amber-600 dark:text-amber-400',
      actionText: '+ Cadastrar Empresa',
      onOpen: () => handleOpenFullView('companies')
    },
    {
      id: 'sac',
      title: 'Cartões Vale Transporte',
      subtitle: 'Emissão física/digital e recargas',
      count: 'SAC & VT',
      icon: CreditCard,
      color: 'bg-yellow-400/20 text-yellow-700 dark:text-yellow-400',
      actionText: '+ Emitir Cartão VT',
      onOpen: () => handleOpenFullView('sac')
    },
    {
      id: 'shifts',
      title: 'Escalas Operacionais',
      subtitle: 'Turnos e escalas de motoristas',
      count: 'Escalas',
      icon: Calendar,
      color: 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-400',
      actionText: '+ Nova Escala',
      onOpen: () => handleOpenFullView('shifts')
    },
    {
      id: 'traffic-violations',
      title: 'Multas de Trânsito',
      subtitle: 'Infrações, autos e pontuação',
      count: 'Multas',
      icon: FileText,
      color: 'bg-red-500/20 text-red-600 dark:text-red-400',
      actionText: '+ Lançar Infração',
      onOpen: () => handleOpenFullView('traffic-violations')
    },
    {
      id: 'users',
      title: 'Controle de Acessos',
      subtitle: 'Usuários, senhas e permissões',
      count: `${(users || []).length} usuários`,
      icon: KeyRound,
      color: 'bg-blue-600/20 text-blue-600 dark:text-blue-400',
      actionText: '+ Novo Usuário',
      onOpen: () => handleOpenFullView('users')
    }
  ], [routes, vehicles, users, companies]);

  // Dynamic bottom bar shortcuts derived from the user's customized & reordered shortcuts!
  // Slot 1: First item in customShortcutIds (fallback to 'timetracking' Ponto)
  // Slot 2: Second item in customShortcutIds (fallback to 'inspection' Vistoria)
  const bottomBarSlot1 = useMemo(() => {
    const id = customShortcutIds[0] || 'timetracking';
    return allAvailableTabs.find(t => t.id === id) || allAvailableTabs.find(t => t.id === 'timetracking') || allAvailableTabs[0];
  }, [customShortcutIds, allAvailableTabs]);

  const bottomBarSlot2 = useMemo(() => {
    const id = customShortcutIds[1] || 'inspection';
    return allAvailableTabs.find(t => t.id === id) || allAvailableTabs.find(t => t.id === 'inspection') || allAvailableTabs[1];
  }, [customShortcutIds, allAvailableTabs]);

  const handleMoveShortcut = (index: number, direction: 'up' | 'down') => {
    setCustomShortcutIds(prev => {
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const item = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = item;
      return copy;
    });
  };

  const handleAddShortcut = (id: string) => {
    if (customShortcutIds.length >= 12) {
      addToast('Você pode escolher até 12 atalhos rápidos', 'warning');
      return;
    }
    setCustomShortcutIds(prev => [...prev, id]);
    addToast('Aba adicionada aos seus atalhos!', 'info');
  };

  const handleRemoveShortcut = (id: string) => {
    if (customShortcutIds.length <= 2) {
      addToast('Mantenha pelo menos 2 atalhos para a barra de navegação inferior', 'warning');
      return;
    }
    setCustomShortcutIds(prev => prev.filter(x => x !== id));
  };

  const handlePinToBottomSlot = (id: string, targetSlot: 0 | 1) => {
    setCustomShortcutIds(prev => {
      const filtered = prev.filter(x => x !== id);
      if (targetSlot === 0) {
        return [id, ...filtered];
      } else {
        const first = filtered[0] || 'timetracking';
        const rest = filtered.slice(1);
        return [first, id, ...rest];
      }
    });
    addToast(`Aba fixada no Slot #${targetSlot + 1} da Barra Inferior!`, 'success');
  };

  const availableUnselectedTabs = useMemo(() => {
    return allAvailableTabs.filter(tab => {
      if (customShortcutIds.includes(tab.id)) return false;
      if (shortcutCategoryFilter !== 'Todas') {
        if (shortcutCategoryFilter === 'Operação' && tab.category !== 'Operacional' && tab.category !== 'Movimentação') return false;
        if (shortcutCategoryFilter === 'Fiscal' && tab.category !== 'Fiscalização' && tab.category !== 'Relatórios') return false;
        if (shortcutCategoryFilter === 'Pessoal' && tab.category !== 'Pessoal' && tab.category !== 'Comunicação') return false;
        if (shortcutCategoryFilter === 'Ajuda' && tab.category !== 'Ajuda' && tab.category !== 'Sistema') return false;
      }
      if (shortcutSearchQuery.trim()) {
        return matchesNormalizedSearch(shortcutSearchQuery, tab.label, tab.description);
      }
      return true;
    });
  }, [allAvailableTabs, customShortcutIds, shortcutCategoryFilter, shortcutSearchQuery]);

  const handleToggleShortcutSelection = (id: string) => {
    setCustomShortcutIds(prev => {
      if (prev.includes(id)) {
        if (prev.length <= 2) {
          addToast('Selecione no mínimo 2 atalhos rápidos para a barra', 'warning');
          return prev;
        }
        return prev.filter(x => x !== id);
      } else {
        if (prev.length >= 12) {
          addToast('Você pode escolher até 12 atalhos rápidos', 'warning');
          return prev;
        }
        return [...prev, id];
      }
    });
  };

  const handleSaveCustomShortcuts = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(customShortcutIds));
      localStorage.setItem('vialivre_mobile_custom_shortcuts', JSON.stringify(customShortcutIds));
    } catch {}
    setIsEditingShortcuts(false);
    addToast('Atalhos rápidos e barra inferior atualizados com sucesso!', 'success');
  };

  const handleResetShortcuts = () => {
    setCustomShortcutIds(defaultShortcuts);
    try {
      localStorage.setItem(storageKey, JSON.stringify(defaultShortcuts));
      localStorage.setItem('vialivre_mobile_custom_shortcuts', JSON.stringify(defaultShortcuts));
    } catch {}
    addToast('Atalhos restaurados para o padrão da sua função.', 'info');
  };

  // Handlers for Ponto, Vistoria, Ocorrência, Viagens
  const handleRegisterPonto = async () => {
    setPontoSubmitting(true);
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const newEntry = {
        id: `ponto-${Date.now()}`,
        type: selectedPontoType,
        time: timeStr,
        location: 'Garagem Central (GPS -23.5505, -46.6333)'
      };

      setTimeTrackingHistory(prev => [newEntry, ...prev]);

      try {
        await db.create('time_tracking', {
          id: `tt-${Date.now()}`,
          system_id: currentUser?.system_id || '44d472ca-9311-45e1-9297-c442e016e1a6',
          user_id: currentUser?.id || 'user-mobile',
          date: todayStr,
          clock_in: timeStr,
          notes: `Batida mobile: ${selectedPontoType} às ${timeStr}`
        } as any);
      } catch (err) {
        console.warn('Fallback time tracking storage:', err);
      }

      addToast(`Ponto registrado com sucesso: ${selectedPontoType} às ${timeStr}`, 'success');
      NotificationService.sendLocalNotification('Ponto Registrado', {
        body: `Sua marcação de ${selectedPontoType} foi confirmada com sucesso às ${timeStr}.`
      });

      // Notificar sistema sobre batida de ponto para liberar abas
      window.dispatchEvent(new CustomEvent('vialivre-clocked-in', { detail: { userId: currentUser?.id } }));
      window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));

      // Ao registrar o ponto, as demais abas são liberadas e abre a primeira aba associada ao cargo por ordem alfabética
      const operationalTabs = allAvailableTabs.filter(t => t.id !== 'timetracking' && t.id !== 'about');
      const firstTab = operationalTabs.length > 0 ? operationalTabs[0] : allAvailableTabs[0];
      if (firstTab) {
        if (firstTab.id === 'operations') {
          setActiveTab('operations');
          setActiveSubView('none');
          setActiveFullView(null);
        } else if (firstTab.id === 'dashboard') {
          setActiveTab('dashboard');
          setActiveSubView('none');
          setActiveFullView(null);
        } else if (firstTab.id === 'inspection') {
          setActiveTab('inspection');
          setActiveSubView('none');
          setActiveFullView(null);
        } else {
          handleOpenFullView(firstTab.id);
        }
      }
    } catch {
      addToast('Erro ao registrar ponto eletrônico', 'error');
    } finally {
      setPontoSubmitting(false);
    }
  };

  const handleSaveInspection = async () => {
    const nextErrors = new Set<string>();
    if (isBlank(inspectionVehicle)) nextErrors.add('vehicle');
    const odoVal = Number(inspectionOdometer);
    if (isBlank(inspectionOdometer) || !Number.isFinite(odoVal) || odoVal < 0) nextErrors.add('odometer');
    if (nextErrors.size > 0) {
      setInspectionErrors(nextErrors);
      addToast('Selecione o veículo e informe um odômetro válido.', 'error');
      return;
    }
    setInspectionErrors(new Set());
    setInspectionSaving(true);
    try {
      const isAprovado = Object.values(checklistItems).every(v => v === 'OK');
      const hasAvaria = Object.values(checklistItems).some(v => v === 'AVARIA');
      const statusResult = hasAvaria ? 'REPROVADO' : isAprovado ? 'APROVADO' : 'RESTRICAO';

      const inspectionPayload: Partial<Inspection> = {
        id: `insp-mob-${Date.now()}`,
        system_id: currentUser?.system_id || 'sys-vialivre-default',
        vehicle_id: inspectionVehicle,
        inspector_id: currentUser?.id || 'inspector-mobile',
        date: todayStr,
        location: 'Pátio Operacional Mobile',
        agency: 'ViaLivre Gestão',
        status: statusResult,
        checklist: {
          pneus: checklistItems.pneus === 'OK',
          freios: checklistItems.freios === 'OK',
          luzes: checklistItems.luzes === 'OK',
          limpeza: checklistItems.limpeza === 'OK',
          documentos: true,
          ar_condicionado: checklistItems.oleo === 'OK'
        },
        notes: `Vistoria Mobile (Odômetro: ${inspectionOdometer} km). Observação: ${inspectionNotes || 'Conforme'}`
      };

      if (onAddInspection) {
        await onAddInspection(inspectionPayload);
      } else {
        await db.create('inspections', inspectionPayload as any);
      }

      addToast(`Vistoria veicular registrada como ${statusResult}!`, 'success');
      setInspectionNotes('');
      setActiveTab('dashboard');
    } catch {
      addToast('Erro ao salvar vistoria veicular', 'error');
    } finally {
      setInspectionSaving(false);
    }
  };

  const handleSaveOccurrence = async () => {
    if (isBlank(occDescription)) {
      setOccError(true);
      addToast('Descreva a ocorrência.', 'error');
      return;
    }
    setOccError(false);
    setOccSaving(true);
    try {
      const occPayload: Partial<IssueReport> = {
        id: `occ-mob-${Date.now()}`,
        system_id: currentUser?.system_id || 'sys-vialivre-default',
        trip_id: activeTrip?.id || 'geral',
        vehicle_id: activeTrip?.bus_number || vehicles[0]?.plate || 'Vtr-01',
        driver_id: currentUser?.id || 'motorista',
        type: occCategory,
        occurrence_type: occCategory,
        category: occCategory,
        severity: occSeverity,
        status: 'ABERTA',
        description: occDescription.trim(),
        suggested_action: 'Avaliar equipe de tráfego/CCO',
        timestamp: new Date().toISOString()
      };

      if (onAddReport) {
        await onAddReport(occPayload);
      } else {
        await db.create('occurrences', occPayload as any);
      }

      addToast('Ocorrência transmitida ao CCO com sucesso!', 'success');
      setOccDescription('');
      setActiveSubView('none');
    } catch {
      addToast('Erro ao transmitir ocorrência', 'error');
    } finally {
      setOccSaving(false);
    }
  };

  const handleUpdateTripQuick = async (status: Trip['status']) => {
    if (!activeTrip) return;
    try {
      const updates: Partial<Trip> = {
        status,
        final_turnstile: passengerCount,
        final_odometer: odometerValue,
        fuel_level: fuelSelection
      };
      if (onUpdateTrip) {
        await onUpdateTrip(activeTrip.id, updates);
      } else {
        await db.update('trips', { id: activeTrip.id, ...updates } as any);
      }
      addToast(`Viagem atualizada para: ${status}`, 'success');
    } catch {
      addToast('Erro ao atualizar status da viagem', 'error');
    }
  };

  const handleCreateTripQuick = async () => {
    const nextErrors = new Set<string>();
    if (isBlank(newTripRoute)) nextErrors.add('route');
    if (isBlank(newTripBus)) nextErrors.add('bus');
    if (isBlank(newTripTime)) nextErrors.add('time');
    if (nextErrors.size > 0) {
      setTripErrors(nextErrors);
      addToast('Preencha rota, veículo e horário de partida.', 'error');
      return;
    }
    setTripErrors(new Set());
    try {
      const tripPayload: Partial<Trip> = {
        id: `trip-mob-${Date.now()}`,
        system_id: currentUser?.system_id || 'sys-vialivre-default',
        route_id: newTripRoute,
        bus_number: newTripBus,
        driver_id: currentUser?.id || 'driver-1',
        driver_name: currentUser?.name || 'Motorista Titular',
        departure_time: newTripTime,
        trip_date: todayStr,
        status: 'Agendada',
        direction: newTripDirection,
        passengers: {},
        initial_turnstile: 0,
        final_turnstile: 0,
        initial_odometer: 100000,
        final_odometer: 100000,
        fuel_level: 'CHEIO'
      };

      if (onAddTrip) {
        await onAddTrip(tripPayload);
      } else {
        await db.create('trips', tripPayload as any);
      }

      addToast('Nova viagem criada com sucesso na escala!', 'success');
      setActiveSubView('none');
    } catch {
      addToast('Erro ao agendar nova viagem', 'error');
    }
  };

  return (
    <div className={`w-full ${isEmbedded ? 'max-w-xl h-full h-[100dvh]' : 'max-w-[412px] h-[732px] shadow-2xl sm:rounded-[36px] sm:border-4 border-slate-300 dark:border-zinc-800'} overflow-x-hidden overflow-y-hidden flex flex-col mx-auto relative select-none font-sans transition-colors duration-300 ${
      themeMode === 'dark' ? 'bg-zinc-950 text-slate-100' : 'bg-slate-50 text-slate-900'
    }`}>
      
      {/* 1. NATIVE ANDROID STATUS BAR (412px standard) */}
      <div className="w-full h-8 px-4 pt-1 flex items-center justify-between text-xs font-bold tracking-wider bg-transparent z-30 shrink-0">
        <span className="text-slate-800 dark:text-zinc-200 font-mono text-xs">{currentTime}</span>
        
        {/* Status Bar Icons: 5G, Wi-Fi, Battery */}
        <div className="flex items-center gap-2.5 text-slate-700 dark:text-zinc-300">
          <div className="flex items-center gap-0.5">
            <span className="text-[10px] font-black tracking-tight">5G</span>
            <div className="flex items-end gap-0.5 h-3">
              <span className="w-0.5 h-1.5 bg-current rounded-full" />
              <span className="w-0.5 h-2 bg-current rounded-full" />
              <span className="w-0.5 h-2.5 bg-current rounded-full" />
              <span className="w-0.5 h-3 bg-current rounded-full" />
            </div>
          </div>
          <Wifi size={14} strokeWidth={2.5} />
          <div className="flex items-center gap-1">
            <span className="text-xs font-bold">98%</span>
            <BatteryCharging size={15} className="text-emerald-500" />
          </div>
        </div>
      </div>

      {/* 2. TOP APP HEADER BAR WITH FIXED HAMBURGER, DESIGN & PALETTE BUTTONS */}
      <div id="tour-mobile-header" className="w-full px-2.5 sm:px-4 py-2 flex items-center justify-between border-b border-slate-200/80 dark:border-zinc-800/80 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md z-30 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {/* Fixed Hamburger Trigger in Header */}
          <button
            id="tour-mobile-hamburger"
            onClick={() => setIsHamburgerOpen(true)}
            className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 flex items-center justify-center hover:bg-yellow-400 hover:text-slate-950 active:scale-95 transition-all shrink-0 shadow-xs"
            title="Abrir Menu de Todas as Abas"
          >
            <Menu size={18} />
          </button>

          <div className="w-7 h-7 rounded-lg bg-yellow-400 flex items-center justify-center p-1 shadow-sm shrink-0">
            <img 
              src={systemSettings?.system_logo || "/Logo_ViaLivre.png"} 
              alt="ViaLivre" 
              className="w-full h-full object-contain"
              onError={(e) => {
                const target = e.currentTarget as HTMLImageElement;
                if (!target.src.endsWith('/Logo_ViaLivre.png')) {
                  target.src = '/Logo_ViaLivre.png';
                }
              }}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <h1 className="text-xs sm:text-sm font-black uppercase tracking-tight truncate leading-none text-slate-950 dark:text-white">
                Via<span className="text-yellow-500">Livre</span>
              </h1>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" title="Online" />
            </div>
            <p className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-widest truncate leading-none mt-0.5">
              Mobile CCO
            </p>
          </div>
        </div>

        {/* Quick Header Actions: Notifications, Tour, Sun/Moon Theme & Desktop */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => startMobileGuidedTour()}
            className="w-8 h-8 rounded-lg text-yellow-600 dark:text-yellow-400 hover:bg-yellow-400/20 flex items-center justify-center transition-all active:scale-90"
            title="Tour Guiado de Boas-Vindas Mobile"
          >
            <Sparkles size={16} />
          </button>

          <button
            onClick={() => setActiveSubView(activeSubView === 'notifications' ? 'none' : 'notifications')}
            className="w-8 h-8 rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center relative transition-all active:scale-90"
            title="Notificações"
          >
            <Bell size={16} />
            {unreadNotifs.length > 0 && (
              <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 bg-red-500 text-white rounded-full text-[8px] font-black flex items-center justify-center border border-white dark:border-zinc-900">
                {unreadNotifs.length > 9 ? '9+' : unreadNotifs.length}
              </span>
            )}
          </button>

          <button
            id="tour-mobile-theme"
            onClick={() => setShowThemeModal(true)}
            className="w-8 h-8 rounded-lg text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center transition-all active:scale-90"
            title="Design e Cores (Ajustar Tema, Cores e Alto Contraste)"
          >
            {themeMode === 'light' ? <Moon size={16} /> : <Sun size={16} className="text-yellow-400" />}
          </button>

          <button
            onClick={onSwitchToDesktop}
            className="h-8 px-2 rounded-lg bg-yellow-400 text-slate-950 font-black text-[11px] uppercase tracking-wider hover:bg-yellow-300 active:scale-95 transition-all shadow-sm flex items-center gap-1"
            title="Alternar para visualização Desktop"
          >
            <Monitor size={13} />
            <span className="font-bold">PC</span>
          </button>
        </div>
      </div>

      {/* 3. OPERATOR USER STRIP */}
      <div className="w-full px-4 py-2 bg-yellow-400/10 dark:bg-yellow-400/5 border-b border-yellow-400/20 flex items-center justify-between text-xs shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-full bg-yellow-400 text-slate-950 font-black flex items-center justify-center text-xs shrink-0 shadow-xs">
            {currentUser?.name?.charAt(0) || 'U'}
          </div>
          <div className="min-w-0">
            <p className="font-black uppercase truncate text-slate-900 dark:text-white text-xs leading-none">
              {currentUser?.name || 'Operador de Campo'}
            </p>
            <p className="text-[10px] font-bold text-slate-600 dark:text-zinc-300 uppercase truncate mt-0.5">
              {currentUser?.job_title || currentUser?.role || 'Motorista Titular'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-lg shrink-0">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Em Serviço</span>
        </div>
      </div>

      {/* 4. SCROLLABLE CONTENT BODY */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-3.5 py-3.5 custom-scrollbar space-y-4 pb-28 w-full">

        {/* SUBVIEW: NOTIFICATIONS MODAL / SHEET */}
        {activeSubView === 'notifications' && (
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-yellow-400 p-4 shadow-xl space-y-3 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Bell size={18} className="text-yellow-500" />
                <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white">Notificações e Alertas</h3>
              </div>
              <button 
                onClick={() => setActiveSubView('none')} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>
            <div className="max-h-52 overflow-y-auto space-y-2 custom-scrollbar pr-1">
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-4 text-center font-medium">Nenhuma notificação no momento.</p>
              ) : (
                notifications.slice(0, 6).map(n => (
                  <div key={n.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/80 border border-slate-200 dark:border-zinc-700 text-left">
                    <p className="text-xs font-black text-slate-900 dark:text-white uppercase leading-snug">{n.title}</p>
                    <p className="text-xs text-slate-700 dark:text-zinc-200 mt-1 leading-relaxed">{n.message}</p>
                    <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase mt-1.5 block">{formatDate(n.created_at)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUBVIEW: EDIT QUICK SHORTCUTS MODAL WITH DRAG-AND-DROP STUDIO (Requested explicitly) */}
        {isEditingShortcuts && (
          <div className="bg-white dark:bg-black rounded-3xl border-2 border-yellow-400 p-4 shadow-2xl space-y-3.5 animate-in fade-in zoom-in-95 duration-200 text-left">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <SlidersHorizontal size={18} className="text-yellow-500" />
                <div>
                  <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white leading-none">
                    Personalizar Ações Rápidas
                  </h3>
                  <span className="text-[10px] text-yellow-600 dark:text-yellow-400 font-bold">
                    Arrastar e Soltar • Barra Personalizada
                  </span>
                </div>
              </div>
              <button 
                onClick={() => setIsEditingShortcuts(false)} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>

            {/* Live Bottom Nav Preview */}
            <div className="p-3 bg-slate-50 dark:bg-zinc-900/90 rounded-2xl border border-slate-200 dark:border-zinc-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-black uppercase text-slate-700 dark:text-zinc-300">
                <span>Sua Barra Inferior Atual</span>
                <span className="text-[10px] text-yellow-600 dark:text-yellow-400 font-bold">Slots #1 e #2 dinâmicos</span>
              </div>
              
              <div className="grid grid-cols-5 gap-1.5 p-2 bg-white dark:bg-black rounded-xl border border-slate-200 dark:border-zinc-800 text-center text-[9px] font-black shadow-inner">
                <div className="p-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-500">
                  <LayoutDashboard size={16} className="mx-auto mb-0.5" />
                  <span>Início</span>
                </div>
                <div className="p-1 rounded-lg bg-yellow-400 text-slate-950 font-black shadow-xs ring-2 ring-yellow-400/40">
                  {React.createElement(bottomBarSlot1.icon, { size: 16, className: 'mx-auto mb-0.5' })}
                  <span className="truncate block max-w-full font-bold">{bottomBarSlot1.label.split('/')[0].split('&')[0].trim()}</span>
                </div>
                <div className="p-1 rounded-lg bg-slate-900 dark:bg-zinc-800 text-yellow-400">
                  <Bus size={16} className="mx-auto mb-0.5" />
                  <span>Operação</span>
                </div>
                <div className="p-1 rounded-lg bg-yellow-400 text-slate-950 font-black shadow-xs ring-2 ring-yellow-400/40">
                  {React.createElement(bottomBarSlot2.icon, { size: 16, className: 'mx-auto mb-0.5' })}
                  <span className="truncate block max-w-full font-bold">{bottomBarSlot2.label.split('/')[0].split('&')[0].trim()}</span>
                </div>
                <div className="p-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-500">
                  <Menu size={16} className="mx-auto mb-0.5" />
                  <span>Mais</span>
                </div>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium leading-tight">
                ⭐ Os <strong>2 primeiros atalhos</strong> da lista abaixo são fixados na sua barra inferior para toque rápido com o polegar!
              </p>
            </div>

            {/* Active Reorderable List (Drag-and-Drop com framer-motion) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-black uppercase text-slate-800 dark:text-zinc-200">
                <span>Atalhos Ativos ({customShortcutIds.length})</span>
                <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-normal">Arraste pela alça ou use ▲ ▼</span>
              </div>

              <Reorder.Group
                axis="y"
                values={customShortcutIds}
                onReorder={(newOrder) => setCustomShortcutIds(newOrder)}
                className="space-y-2 max-h-56 overflow-y-auto custom-scrollbar pr-1"
              >
                {customShortcutIds.map((id, index) => {
                  const tab = allAvailableTabs.find(t => t.id === id);
                  if (!tab) return null;
                  const Icon = tab.icon;
                  const isBottomSlot = index < 2;

                  return (
                    <Reorder.Item
                      key={id}
                      value={id}
                      className={`p-2.5 rounded-2xl border-2 flex items-center justify-between gap-2 bg-white dark:bg-zinc-900 transition-shadow select-none ${
                        isBottomSlot 
                          ? 'border-yellow-400 shadow-sm ring-1 ring-yellow-400/30' 
                          : 'border-slate-200 dark:border-zinc-800'
                      }`}
                      whileDrag={{ scale: 1.03, boxShadow: '0 12px 24px rgba(0,0,0,0.3)', zIndex: 50 }}
                    >
                      {/* Drag Handle */}
                      <div 
                        className="p-1.5 -ml-1 text-slate-400 hover:text-yellow-600 dark:hover:text-yellow-400 cursor-grab active:cursor-grabbing touch-none shrink-0"
                        title="Arrastar e soltar para reordenar"
                      >
                        <GripVertical size={18} />
                      </div>

                      {/* Icon & Label */}
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${tab.color}`}>
                          <Icon size={16} />
                        </div>
                        <div className="min-w-0 text-left">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-black uppercase text-slate-900 dark:text-white truncate">
                              {tab.label}
                            </span>
                            {isBottomSlot && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md bg-yellow-400 text-slate-950 shrink-0">
                                ⭐ Barra #{index + 1}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                            {tab.description}
                          </p>
                        </div>
                      </div>

                      {/* Quick Reorder Controls (▲ / ▼) and Remove */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveShortcut(index, 'up')}
                          disabled={index === 0}
                          className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center active:scale-90"
                          title="Mover para cima"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveShortcut(index, 'down')}
                          disabled={index === customShortcutIds.length - 1}
                          className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center active:scale-90"
                          title="Mover para baixo"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveShortcut(id)}
                          className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 hover:bg-rose-600 hover:text-white flex items-center justify-center active:scale-90 transition-colors ml-0.5"
                          title="Remover dos atalhos"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </Reorder.Item>
                  );
                })}
              </Reorder.Group>
            </div>

            {/* Add More Functional Tabs Section (como Ponto, Escalas, Avisos...) */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800 text-left">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-slate-800 dark:text-zinc-200">
                  Adicionar Mais Abas Liberadas
                </span>
                <span className="text-[10px] text-slate-500 dark:text-zinc-400">
                  {availableUnselectedTabs.length} disponíveis
                </span>
              </div>

              {/* Search & Categories */}
              <div className="space-y-2">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Filtrar abas liberadas (ex: Ponto, Escala, Avisos)..."
                    value={shortcutSearchQuery}
                    onChange={(e) => setShortcutSearchQuery(e.target.value)}
                    className="w-full h-9 pl-8 pr-3 text-xs bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl outline-none focus:border-yellow-400 text-slate-900 dark:text-white"
                  />
                  {shortcutSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setShortcutSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Category Pills */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-[10px] font-black uppercase">
                  {['Todas', 'Operação', 'Fiscal', 'Pessoal', 'Ajuda'].map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setShortcutCategoryFilter(cat)}
                      className={`px-2.5 py-1 rounded-xl transition-all shrink-0 ${
                        shortcutCategoryFilter === cat
                          ? 'bg-yellow-400 text-slate-950 shadow-xs'
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Available Unselected Tabs */}
              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                {availableUnselectedTabs.length === 0 ? (
                  <p className="text-xs text-center text-slate-400 py-3">
                    {shortcutSearchQuery ? 'Nenhuma aba encontrada com esse nome.' : 'Todas as abas liberadas já estão em seus atalhos!'}
                  </p>
                ) : (
                  availableUnselectedTabs.map(tab => {
                    const Icon = tab.icon;
                    return (
                      <div
                        key={tab.id}
                        className="p-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900/60 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${tab.color}`}>
                            <Icon size={14} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black uppercase text-slate-900 dark:text-white truncate">
                              {tab.label}
                            </p>
                            <p className="text-[9px] text-slate-500 dark:text-zinc-400 truncate">
                              {tab.description}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAddShortcut(tab.id)}
                          className="px-2.5 py-1 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black text-[10px] uppercase tracking-wider active:scale-95 transition-all shadow-xs shrink-0 flex items-center gap-1"
                        >
                          <Plus size={12} strokeWidth={3} />
                          <span>Adicionar</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={handleResetShortcuts}
                className="flex-1 min-h-[46px] py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-black uppercase active:scale-95 transition-all"
              >
                Padrão
              </button>

              <button
                type="button"
                onClick={handleSaveCustomShortcuts}
                className="flex-[2] min-h-[46px] py-2.5 px-3 rounded-2xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-xs font-black uppercase tracking-wider shadow-md active:scale-95 transition-all"
              >
                Salvar Atalhos ({customShortcutIds.length})
              </button>
            </div>
          </div>
        )}

        {/* SUBVIEW: NEW TRIP MODAL */}
        {activeSubView === 'new-trip' && (
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-yellow-400 p-4 shadow-xl space-y-3.5 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <PlayCircle size={18} className="text-yellow-500" />
                <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white">Nova Viagem Operacional</h3>
              </div>
              <button 
                onClick={() => setActiveSubView('none')} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>
            
            <div className="space-y-3 text-left">
              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Linha / Rota *</label>
                <SearchableSelect
                  value={newTripRoute}
                  onChange={(val) => { setTripErrors(prev => { const n = new Set(prev); n.delete('route'); return n; }); setNewTripRoute(val); }}
                  emptyOptionLabel="Selecione uma rota..."
                  placeholder="Selecione uma rota..."
                  searchPlaceholder="Pesquisar linha por código, origem ou destino..."
                  allowClear
                  buttonClassName={`w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${tripErrors.has('route') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-yellow-400/70 dark:border-zinc-700'} rounded-2xl text-xs font-bold outline-none uppercase focus:border-yellow-400`}
                  options={routes.map(r => ({
                    value: r.id,
                    label: `${r.code ? `[${r.code}] ` : ''}${r.origin} ➔ ${r.destination}`,
                    sublabel: r.prefixo_linha || r.name || undefined,
                    searchText: buildSearchText(r.prefixo_linha, r.code, r.name, r.origin, r.destination, r.via1, r.via2, r.via3, ...(r.stops || []))
                  }))}
                />
              </div>

              <div className="flex flex-col gap-3 w-full">
                <div>
                  <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Carro / Prefixo *</label>
                  <SearchableSelect
                    value={newTripBus}
                    onChange={(val) => { setTripErrors(prev => { const n = new Set(prev); n.delete('bus'); return n; }); setNewTripBus(val); }}
                    emptyOptionLabel="Selecione..."
                    placeholder="Selecione..."
                    searchPlaceholder="Pesquisar veículo por prefixo, placa ou modelo..."
                    allowClear
                    buttonClassName={`w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${tripErrors.has('bus') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-yellow-400/70 dark:border-zinc-700'} rounded-2xl text-xs font-bold outline-none uppercase focus:border-yellow-400`}
                    options={vehicles.map(v => ({
                      value: v.prefix || v.plate,
                      label: `Carro ${v.prefix || v.plate}`,
                      sublabel: [v.plate, v.model].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(v.prefix, v.plate, v.model, v.chassis)
                    }))}
                  />
                </div>
                <div>
                  <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Horário Partida *</label>
                  <input
                    type="time"
                    value={newTripTime}
                    onChange={(e) => { setTripErrors(prev => { const n = new Set(prev); n.delete('time'); return n; }); setNewTripTime(e.target.value); }}
                    className={`w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${tripErrors.has('time') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-200 dark:border-zinc-700'} rounded-2xl text-sm font-bold outline-none focus:border-yellow-400`}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Sentido da Viagem</label>
                <div className="flex flex-col gap-2.5 w-full">
                  <button
                    type="button"
                    onClick={() => setNewTripDirection('IDA')}
                    className={`w-full min-h-[48px] rounded-2xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 ${
                      newTripDirection === 'IDA' 
                        ? 'bg-yellow-400 text-slate-950 font-black ring-2 ring-yellow-400/50' 
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200'
                    }`}
                  >
                    <span>IDA</span>
                    <ArrowRight size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewTripDirection('VOLTA')}
                    className={`w-full min-h-[48px] rounded-2xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 ${
                      newTripDirection === 'VOLTA' 
                        ? 'bg-yellow-400 text-slate-950 font-black ring-2 ring-yellow-400/50' 
                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200'
                    }`}
                  >
                    <span>VOLTA</span>
                    <ArrowRight size={14} className="rotate-180" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCreateTripQuick}
                className="w-full min-h-[50px] py-3.5 bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black text-xs uppercase tracking-wider rounded-2xl shadow-md active:scale-95 transition-all mt-2"
              >
                Confirmar e Iniciar Viagem
              </button>
            </div>
          </div>
        )}

        {/* SUBVIEW: NEW OCCURRENCE MODAL */}
        {activeSubView === 'new-occurrence' && (
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-red-500 p-4 shadow-xl space-y-3.5 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <AlertTriangle size={18} className="text-red-500" />
                <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white">Relato de Ocorrência</h3>
              </div>
              <button 
                onClick={() => setActiveSubView('none')} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-left">
              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Categoria</label>
                <div className="flex flex-col gap-2 w-full">
                  {(['TRANSITO', 'MECANICA', 'PASSAGEIRO'] as const).map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setOccCategory(cat)}
                      className={`w-full min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-black uppercase transition-all shadow-xs active:scale-95 text-center ${
                        occCategory === cat 
                          ? 'bg-red-500 text-white shadow-md' 
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Gravidade</label>
                <div className="flex flex-col gap-2 w-full">
                  {(['BAIXA', 'MEDIA', 'ALTA'] as const).map(sev => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setOccSeverity(sev)}
                      className={`w-full min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-black uppercase transition-all shadow-xs active:scale-95 text-center ${
                        occSeverity === sev 
                          ? sev === 'ALTA' ? 'bg-red-600 text-white' : sev === 'MEDIA' ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white' 
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Descrição do Ocorrido *</label>
                <textarea
                  value={occDescription}
                  onChange={(e) => { setOccError(false); setOccDescription(e.target.value); }}
                  placeholder="Informe local, motivo (ex: pane mecânica, trânsito lento, colisão)..."
                  rows={3}
                  className={`w-full p-3 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${occError ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-200 dark:border-zinc-700'} rounded-2xl text-xs font-medium outline-none focus:border-red-500 placeholder-slate-400 dark:placeholder-zinc-500`}
                />
              </div>

              <button
                type="button"
                onClick={handleSaveOccurrence}
                disabled={occSaving}
                className="w-full min-h-[50px] py-3.5 bg-red-600 hover:bg-red-500 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {occSaving ? <RefreshCw size={16} className="animate-spin" /> : <Send size={16} />}
                <span>Transmitir ao CCO</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: INÍCIO / DASHBOARD */}
        {activeTab === 'dashboard' && (
          <div className="space-y-4">
            
            {/* Mobile Welcome Tour Onboarding Banner */}
            {showWelcomeTourBanner && (
              <div className="bg-gradient-to-r from-yellow-400 via-amber-400 to-yellow-500 text-slate-950 p-3.5 rounded-3xl shadow-lg flex items-center justify-between gap-3 text-left animate-in slide-in-from-top-2 duration-300">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-black/10 flex items-center justify-center shrink-0">
                    <Sparkles size={20} className="text-slate-950" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black uppercase tracking-tight leading-tight">Novo no ViaLivre Mobile?</p>
                    <p className="text-[10px] font-bold text-slate-900/80 leading-tight mt-0.5">Aprenda gestos, menu e atalhos em 1 minuto.</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => {
                      startMobileGuidedTour({
                        onFinish: () => setShowWelcomeTourBanner(false)
                      });
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-950 text-yellow-400 text-[10px] font-black uppercase tracking-wider shadow-sm hover:bg-slate-900 active:scale-95 transition-all"
                  >
                    Iniciar Tour
                  </button>
                  <button
                    onClick={() => setShowWelcomeTourBanner(false)}
                    className="w-7 h-7 rounded-xl bg-black/10 hover:bg-black/20 text-slate-900 flex items-center justify-center transition-all"
                    title="Dispensar"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {/* Subscription Alert (if expiring) */}
            {subscription && (
              <SubscriptionExpirationAlert 
                subscription={subscription} 
                onForceBackup={onForceBackup}
                dismissible={true}
              />
            )}

            {/* Gesture Navigation & Thumb Tips Bar */}
            <div 
              id="tour-mobile-gestures"
              className="p-3 bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black uppercase text-slate-900 dark:text-white truncate">
                    Navegação por Gestos & Polegares
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                    Deslize para baixo para fechar gavetas e arraste atalhos.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => startMobileGuidedTour()}
                className="px-2.5 py-1.5 rounded-xl bg-yellow-400/20 hover:bg-yellow-400 text-yellow-800 dark:text-yellow-400 hover:text-slate-950 font-black text-[10px] uppercase tracking-wider transition-all active:scale-95 shrink-0 flex items-center gap-1"
              >
                <Sparkles size={12} />
                <span>Tour</span>
              </button>
            </div>

            {/* SEÇÃO: CADASTROS DO SISTEMA (CARDS NA HORIZONTAL) */}
            <div className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                    <Briefcase size={16} />
                  </div>
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                      Cadastros do Sistema
                    </h4>
                    <p className="text-[9px] font-bold text-slate-400">
                      Deslize para o lado para navegar e cadastrar
                    </p>
                  </div>
                </div>
                <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-yellow-400 text-slate-950">
                  {systemRegistrationCards.length} Módulos
                </span>
              </div>

              {/* CARDS NA HORIZONTAL COM SNAP SCROLL */}
              <div className="flex items-stretch gap-3 overflow-x-auto pb-2 custom-scrollbar snap-x snap-mandatory pt-1">
                {systemRegistrationCards.map(item => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.id}
                      onClick={item.onOpen}
                      className="w-64 min-w-[256px] p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-800/80 border-2 border-slate-200 dark:border-zinc-700 hover:border-yellow-400 dark:hover:border-yellow-400 transition-all flex flex-col justify-between snap-start cursor-pointer active:scale-98 shadow-xs group"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform ${item.color}`}>
                          <Icon size={20} />
                        </div>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300">
                          {item.count}
                        </span>
                      </div>

                      <div className="my-2.5">
                        <h5 className="text-xs font-black uppercase text-slate-900 dark:text-white group-hover:text-yellow-600 dark:group-hover:text-yellow-400 transition-colors">
                          {item.title}
                        </h5>
                        <p className="text-[10px] text-slate-500 dark:text-zinc-400 mt-0.5 line-clamp-1">
                          {item.subtitle}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-slate-200/80 dark:border-zinc-700 flex items-center justify-between">
                        <span className="text-[9px] font-black text-yellow-600 dark:text-yellow-400 uppercase flex items-center gap-1">
                          Gerenciar
                          <ChevronRight size={12} />
                        </span>
                        <span className="text-[9px] font-black uppercase text-slate-600 dark:text-zinc-300 px-2 py-0.5 rounded bg-yellow-400/20">
                          {item.actionText}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quick KPI Summary Cards (Grid 2 colunas / Layout Horizontal) */}
            <div className="grid grid-cols-2 gap-2.5 w-full">
              <div className="bg-white dark:bg-zinc-900 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-yellow-600 dark:text-yellow-400">Viagens Hoje</span>
                  <p className="text-xl font-black mt-0.5 text-slate-900 dark:text-white leading-none">
                    {todayTrips.length}
                  </p>
                  <span className="text-[9px] text-slate-500 dark:text-zinc-400 font-bold block mt-1">
                    {todayTrips.filter(t => t.status === 'Em Rota' || t.status === 'Em Andamento').length} ativas
                  </span>
                </div>
                <div className="w-8 h-8 rounded-xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
                  <Bus size={16} />
                </div>
              </div>

              <div className="bg-white dark:bg-zinc-900 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Pontualidade</span>
                  <p className="text-xl font-black mt-0.5 text-slate-900 dark:text-white leading-none">
                    {realPunctuality}
                  </p>
                  <span className="text-[9px] text-emerald-500 font-bold block mt-1">
                    {realPunctualitySubtitle}
                  </span>
                </div>
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={16} />
                </div>
              </div>

              <div className="bg-white dark:bg-zinc-900 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400">Frota Ativa</span>
                  <p className="text-xl font-black mt-0.5 text-slate-900 dark:text-white leading-none">
                    {realActiveFleetCount}
                  </p>
                  <span className="text-[9px] text-slate-500 dark:text-zinc-400 font-bold block mt-1">
                    {realActiveFleetCount === 1 ? 'veículo ativo' : 'veículos ativos'}
                  </span>
                </div>
                <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Compass size={16} />
                </div>
              </div>

              <div className="bg-white dark:bg-zinc-900 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-purple-600 dark:text-purple-400">Passageiros</span>
                  <p className="text-xl font-black mt-0.5 text-slate-900 dark:text-white leading-none">
                    {realPassengersCount}
                  </p>
                  <span className="text-[9px] text-slate-500 dark:text-zinc-400 font-bold block mt-1">
                    registrados no Supabase
                  </span>
                </div>
                <div className="w-8 h-8 rounded-xl bg-purple-500/20 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                  <Users size={16} />
                </div>
              </div>
            </div>

            {/* Ações Rápidas de Campo - Vertical Access Buttons */}
            <div id="tour-mobile-quick-actions" className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200">
                    Ações Rápidas de Campo
                  </span>
                  <span className="text-[9px] font-black text-yellow-700 dark:text-yellow-400 uppercase bg-yellow-400/20 px-1.5 py-0.5 rounded-md">
                    {activeShortcuts.length}
                  </span>
                </div>
                
                {/* Button to edit / customize shortcuts with Drag & Drop */}
                <button
                  type="button"
                  onClick={() => setIsEditingShortcuts(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-yellow-400/20 hover:bg-yellow-400 text-yellow-800 dark:text-yellow-400 hover:text-slate-950 font-black text-[10px] uppercase tracking-wider transition-all active:scale-95 shadow-xs"
                  title="Personalizar e Reordenar Atalhos (Drag & Drop)"
                >
                  <GripVertical size={13} />
                  <span>Organizar</span>
                </button>
              </div>

              {/* Subtitle explaining the bottom bar link */}
              <div className="mb-3 px-2 py-1 bg-yellow-400/10 rounded-xl border border-yellow-400/20 flex items-center justify-between text-[9px] font-bold text-yellow-800 dark:text-yellow-400">
                <span>⭐ Na Barra Inferior: <strong>{bottomBarSlot1.label.split('/')[0].trim()}</strong> & <strong>{bottomBarSlot2.label.split('/')[0].trim()}</strong></span>
                <span className="text-[8px] uppercase opacity-75">1-toque</span>
              </div>

              {/* Dynamic Vertical List of Custom Shortcuts */}
              <div className="flex flex-col gap-2 w-full">
                {activeShortcuts.map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <button
                      key={shortcut.id}
                      onClick={shortcut.action}
                      className="w-full min-h-[50px] p-2.5 rounded-2xl bg-slate-50 dark:bg-zinc-800/80 hover:bg-yellow-400/20 active:scale-98 transition-all flex items-center justify-between text-left group border border-slate-200/80 dark:border-zinc-700/80"
                      title={shortcut.label}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center group-hover:scale-105 transition-transform shadow-xs shrink-0 ${shortcut.color}`}>
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-black uppercase text-slate-900 dark:text-zinc-100 truncate block">
                            {shortcut.label}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-zinc-400 truncate block">
                            {shortcut.description || 'Toque para acessar'}
                          </span>
                        </div>
                      </div>
                      <ChevronRight size={16} className="text-slate-400 group-hover:text-yellow-500 group-hover:translate-x-0.5 transition-all shrink-0 ml-2" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active / Current Trip Card */}
            {activeTrip && (
              <div className="bg-gradient-to-br from-yellow-400/20 via-amber-400/10 to-transparent dark:from-yellow-400/10 dark:via-zinc-900 dark:to-zinc-900 p-4 rounded-3xl border-2 border-yellow-400/50 shadow-sm text-left space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase bg-yellow-400 text-slate-950 px-2.5 py-1 rounded-lg tracking-wider">
                    {activeTrip.status || 'Em Rota'}
                  </span>
                  <span className="text-xs font-black text-slate-900 dark:text-white">
                    Saída: {activeTrip.departure_time || '08:00'}
                  </span>
                </div>

                <div>
                  <h4 className="text-sm font-black uppercase text-slate-950 dark:text-white leading-tight">
                    Carro {activeTrip.bus_number} • {routes.find(r => r.id === activeTrip.route_id)?.origin || 'Terminal'} ➔ {routes.find(r => r.id === activeTrip.route_id)?.destination || 'Centro'}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 font-bold uppercase mt-1">
                    Motorista: {activeTrip.driver_name || currentUser?.name || 'Não atribuído'}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-yellow-400/20">
                  <div className="text-xs font-black text-slate-700 dark:text-zinc-300">
                    Catraca: <span className="text-yellow-600 dark:text-yellow-400 text-sm">{passengerCount}</span>
                  </div>
                  <button
                    onClick={() => setActiveTab('operations')}
                    className="h-10 px-3.5 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
                  >
                    <span>Painel da Viagem</span>
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}

            {/* Company Notices Teaser */}
            <div className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm text-left space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200">
                  Mural da Garagem
                </span>
                <button
                  onClick={() => setActiveSubView('notices')}
                  className="text-xs font-black text-yellow-600 dark:text-yellow-400 uppercase"
                >
                  Ver Todos ({notices.length})
                </button>
              </div>

              {notices.length > 0 ? (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700">
                  <p className="text-xs font-black uppercase text-slate-900 dark:text-white leading-tight">
                    {notices[0].title}
                  </p>
                  <p className="text-xs text-slate-700 dark:text-zinc-300 mt-1 line-clamp-2 leading-relaxed">
                    {notices[0].content}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-zinc-400 py-2 text-center">Nenhum aviso urgente no momento.</p>
              )}
            </div>

          </div>
        )}

        {/* TAB 2: OPERACIONAL / VIAGENS */}
        {activeTab === 'operations' && (
          <div className="space-y-4 text-left">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                <Bus size={16} className="text-yellow-500" />
                <span>Centro Operacional Mobile</span>
              </h3>
              <button
                onClick={() => setActiveSubView('new-trip')}
                className="h-9 px-3 bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl shadow-sm flex items-center gap-1 active:scale-95 transition-all"
              >
                <Plus size={14} />
                <span>Nova</span>
              </button>
            </div>

            {/* Active Trip Selector (horizontal pills with thumb touch >= 44px) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
              {todayTrips.map(t => (
                <button
                  key={t.id}
                  onClick={() => setSelectedTripId(t.id)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-2xl text-xs font-black uppercase whitespace-nowrap transition-all border-2 ${
                    selectedTripId === t.id
                      ? 'bg-yellow-400 text-slate-950 border-yellow-400 shadow-sm'
                      : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
                  }`}
                >
                  Carro {t.bus_number} • {t.departure_time}
                </button>
              ))}
            </div>

            {activeTrip ? (
              <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-yellow-400 p-4 shadow-md space-y-3.5">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-2.5">
                  <div>
                    <span className="text-[10px] font-black uppercase text-yellow-600 dark:text-yellow-400 tracking-wider">
                      Viagem Ativa
                    </span>
                    <h4 className="text-base font-black text-slate-900 dark:text-white uppercase leading-none mt-0.5">
                      Carro {activeTrip.bus_number}
                    </h4>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleUpdateTripQuick('Em Rota')}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-black uppercase transition-all ${
                        activeTrip.status === 'Em Rota'
                          ? 'bg-emerald-500 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      Em Rota
                    </button>
                    <button
                      onClick={() => handleUpdateTripQuick('Concluída')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-black uppercase bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all"
                    >
                      Finalizar
                    </button>
                  </div>
                </div>

                {/* Sentido IDA / VOLTA (Vertical Layout) */}
                <div>
                  <label className="text-xs font-black uppercase text-slate-700 dark:text-zinc-200 mb-1.5 block">Sentido do Itinerário</label>
                  <div className="flex flex-col gap-2.5 w-full">
                    <button
                      onClick={async () => {
                        if (onUpdateTrip) await onUpdateTrip(activeTrip.id, { direction: 'IDA' });
                      }}
                      className={`w-full min-h-[48px] rounded-2xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 active:scale-95 ${
                        activeTrip.direction === 'IDA' 
                          ? 'bg-yellow-400 text-slate-950 font-black shadow-sm ring-2 ring-yellow-400/40' 
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      <span>IDA</span>
                      <ArrowRight size={14} />
                    </button>
                    <button
                      onClick={async () => {
                        if (onUpdateTrip) await onUpdateTrip(activeTrip.id, { direction: 'VOLTA' });
                      }}
                      className={`w-full min-h-[48px] rounded-2xl text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 active:scale-95 ${
                        activeTrip.direction === 'VOLTA' 
                          ? 'bg-yellow-400 text-slate-950 font-black shadow-sm ring-2 ring-yellow-400/40' 
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      <ArrowRight size={14} className="rotate-180" />
                      <span>VOLTA</span>
                    </button>
                  </div>
                </div>

                {/* Catraca Digital (+1, +5, Salvar) in Vertical Layout */}
                <div className="bg-slate-50 dark:bg-zinc-800/70 p-3.5 rounded-2xl border border-slate-200/80 dark:border-zinc-700/80">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-xs font-black uppercase text-slate-700 dark:text-zinc-200">Contador de Catraca</span>
                    <span className="text-xl font-black text-slate-900 dark:text-white font-mono">{passengerCount}</span>
                  </div>
                  <div className="flex flex-col gap-2 w-full">
                    <div className="grid grid-cols-2 gap-2 w-full">
                      <button
                        onClick={() => setPassengerCount(prev => prev + 1)}
                        className="w-full min-h-[46px] py-2.5 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-xl text-xs font-black uppercase shadow-sm active:scale-95 transition-all"
                      >
                        +1 Pass.
                      </button>
                      <button
                        onClick={() => setPassengerCount(prev => prev + 5)}
                        className="w-full min-h-[46px] py-2.5 bg-slate-200 dark:bg-zinc-700 hover:bg-slate-300 text-slate-900 dark:text-white rounded-xl text-xs font-black uppercase active:scale-95 transition-all"
                      >
                        +5 Pass.
                      </button>
                    </div>
                    <button
                      onClick={() => handleUpdateTripQuick(activeTrip.status)}
                      className="w-full min-h-[48px] py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase active:scale-95 transition-all shadow-sm"
                    >
                      Salvar Catraca
                    </button>
                  </div>
                </div>

                {/* Combustível & Odômetro (Vertical Stack) */}
                <div className="flex flex-col gap-3 w-full">
                  <div className="bg-slate-50 dark:bg-zinc-800/70 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-700/80">
                    <label className="text-xs font-black uppercase text-slate-600 dark:text-zinc-300 flex items-center gap-1.5 mb-1.5">
                      <Fuel size={14} /> Combustível
                    </label>
                    <SearchableSelect
                      value={fuelSelection}
                      onChange={(val) => setFuelSelection(val as any)}
                      buttonClassName="w-full h-11 px-3 bg-white dark:bg-zinc-900 border-2 border-yellow-400/70 dark:border-zinc-700 rounded-xl text-xs font-black text-slate-900 dark:text-zinc-100 uppercase outline-none focus:border-yellow-400"
                      searchPlaceholder="Pesquisar nível..."
                      options={[
                        { value: 'CHEIO', label: 'Cheio (4/4)' },
                        { value: '3/4', label: '3/4 Tanque' },
                        { value: '1/2', label: '1/2 Tanque' },
                        { value: '1/4', label: '1/4 Tanque' },
                        { value: 'RESERVA', label: 'Reserva !' }
                      ]}
                    />
                  </div>

                  <div className="bg-slate-50 dark:bg-zinc-800/70 p-3 rounded-2xl border border-slate-200/80 dark:border-zinc-700/80">
                    <label className="text-xs font-black uppercase text-slate-600 dark:text-zinc-300 mb-1.5 block">
                      Odômetro (KM)
                    </label>
                    <input
                      type="number"
                      value={odometerValue}
                      onChange={(e) => setOdometerValue(Number(e.target.value))}
                      className="w-full h-11 px-3 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl text-xs font-black text-slate-900 dark:text-white font-mono uppercase outline-none focus:border-yellow-400"
                    />
                  </div>
                </div>

                {/* SOS & Incident Buttons (Vertical Stack) */}
                <div className="flex flex-col gap-2.5 pt-1 w-full">
                  <button
                    onClick={() => {
                      NotificationService.sendLocalNotification('ALERTA SOS DISPARADO', {
                        body: `Viagem Carro ${activeTrip.bus_number} solicitou apoio imediato do CCO.`
                      });
                      addToast('Sinal de emergência transmitido ao CCO!', 'error');
                    }}
                    className="w-full min-h-[48px] py-3 bg-red-600 hover:bg-red-500 text-white rounded-2xl text-xs font-black uppercase shadow-md active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    <ShieldAlert size={16} />
                    <span>Botão SOS (Emergência)</span>
                  </button>

                  <button
                    onClick={() => setActiveSubView('new-occurrence')}
                    className="w-full min-h-[48px] py-3 bg-slate-900 dark:bg-zinc-800 hover:bg-slate-800 text-white rounded-2xl text-xs font-black uppercase shadow-md active:scale-95 transition-all flex items-center justify-center gap-2"
                  >
                    <AlertTriangle size={16} className="text-yellow-400" />
                    <span>Registrar Ocorrência</span>
                  </button>
                </div>

              </div>
            ) : (
              <div className="bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-800 p-8 text-center space-y-3">
                <Bus size={36} className="mx-auto text-slate-400 dark:text-zinc-500" />
                <p className="text-sm font-black uppercase text-slate-800 dark:text-zinc-200">Nenhuma viagem em curso</p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">Clique em "Nova" para criar ou iniciar uma viagem na escala.</p>
                <button
                  onClick={() => setActiveSubView('new-trip')}
                  className="min-h-[48px] px-6 py-3 bg-yellow-400 text-slate-950 rounded-2xl text-xs font-black uppercase shadow-md active:scale-95 transition-all"
                >
                  Iniciar Viagem Agora
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PONTO ELETRÔNICO */}
        {activeTab === 'timetracking' && (
          <div className="space-y-4 text-left">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                <Timer size={16} className="text-emerald-500" />
                <span>Ponto Eletrônico Digital</span>
              </h3>
              <span className="text-[10px] font-bold text-slate-600 dark:text-zinc-300 uppercase bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 rounded-md">
                Portaria 671 / MTP
              </span>
            </div>

            {/* Giant Live Clock Card */}
            <div className="bg-gradient-to-br from-slate-900 to-zinc-950 text-white p-5 rounded-3xl border-2 border-emerald-500/40 shadow-xl text-center space-y-1 relative overflow-hidden">
              <span className="text-xs font-black uppercase tracking-widest text-emerald-400">
                Horário Oficial de Brasília
              </span>
              <p className="text-4xl font-black tracking-tight font-mono text-white py-1">
                {currentSecondsTime}
              </p>
              <p className="text-xs text-slate-300 font-bold uppercase">
                {new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
              </p>

              <div className="pt-2 flex items-center justify-center gap-1.5 text-xs text-emerald-400 font-black">
                <MapPin size={14} />
                <span>Garagem Central (GPS Confirmado)</span>
              </div>
            </div>

            {/* Ponto Selector & Big Button */}
            <div className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm space-y-3.5">
              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-2 block">
                  Tipo de Registro
                </label>
                <div className="flex flex-col gap-2 w-full">
                  {(['Entrada', 'Saída Almoço', 'Volta Almoço', 'Fim Turno'] as const).map(tipo => (
                    <button
                      key={tipo}
                      type="button"
                      onClick={() => setSelectedPontoType(tipo)}
                      className={`w-full min-h-[46px] py-2.5 px-3 rounded-2xl text-xs font-black uppercase transition-all active:scale-95 text-center ${
                        selectedPontoType === tipo
                          ? 'bg-emerald-600 text-white shadow-md ring-2 ring-emerald-400/50'
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 hover:bg-slate-200'
                      }`}
                    >
                      {tipo}
                    </button>
                  ))}
                </div>
              </div>

              {/* Big Biometric Registration Button */}
              <button
                type="button"
                onClick={handleRegisterPonto}
                disabled={pontoSubmitting}
                className="w-full min-h-[54px] py-4 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-black text-sm uppercase tracking-widest rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2.5 mt-2"
              >
                {pontoSubmitting ? (
                  <RefreshCw size={22} className="animate-spin" />
                ) : (
                  <Timer size={22} />
                )}
                <span>Bater Ponto Agora</span>
              </button>
            </div>

            {/* Today's History */}
            <div className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm space-y-2.5">
              <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 block">
                Marcações Realizadas Hoje
              </span>

              <div className="space-y-2">
                {timeTrackingHistory.map(entry => (
                  <div key={entry.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                      <div>
                        <p className="font-black text-slate-900 dark:text-white uppercase leading-none">{entry.type}</p>
                        <p className="text-[10px] text-slate-500 dark:text-zinc-400 mt-1">{entry.location}</p>
                      </div>
                    </div>
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-zinc-100">{entry.time}</span>
                  </div>
                ))}
              </div>
            </div>

          </div>
        )}

        {/* TAB 4: VISTORIA VEICULAR / CHECKLIST */}
        {activeTab === 'inspection' && (
          <div className="space-y-4 text-left">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2">
                <ClipboardCheck size={16} className="text-blue-500" />
                <span>Vistoria e Checklist 360°</span>
              </h3>
              <span className="text-[10px] font-bold text-slate-600 dark:text-zinc-300 uppercase bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 rounded-md">
                Pré-Viagem
              </span>
            </div>

            <div className="bg-white dark:bg-zinc-900 p-4 rounded-3xl border border-slate-200/80 dark:border-zinc-800 shadow-sm space-y-3.5">
              {/* Vehicle Selection & Odometer (Vertical Layout) */}
              <div className="flex flex-col gap-3 w-full">
                <div>
                  <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Veículo *</label>
                  <SearchableSelect
                    value={inspectionVehicle}
                    onChange={(val) => { setInspectionErrors(prev => { const n = new Set(prev); n.delete('vehicle'); return n; }); setInspectionVehicle(val); }}
                    buttonClassName={`w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${inspectionErrors.has('vehicle') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-yellow-400/70 dark:border-zinc-700'} rounded-2xl text-xs font-bold outline-none uppercase focus:border-yellow-400`}
                    placeholder="Selecione o veículo..."
                    searchPlaceholder="Pesquisar veículo por prefixo, placa ou modelo..."
                    options={vehicles.map(v => ({
                      value: v.plate || v.id,
                      label: `Carro ${v.prefix || v.plate}`,
                      sublabel: [v.plate, v.model].filter(Boolean).join(' • ') || undefined,
                      searchText: buildSearchText(v.prefix, v.plate, v.model, v.chassis)
                    }))}
                  />
                </div>

                <div>
                  <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Odômetro Saída *</label>
                  <input
                    type="number"
                    value={inspectionOdometer}
                    onChange={(e) => { setInspectionErrors(prev => { const n = new Set(prev); n.delete('odometer'); return n; }); setInspectionOdometer(e.target.value); }}
                    className={`w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 ${inspectionErrors.has('odometer') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-200 dark:border-zinc-700'} rounded-2xl text-xs font-bold font-mono outline-none focus:border-blue-400`}
                  />
                </div>
              </div>

              {/* 6 Essential Checklist Items (Vertical Layout) */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 block">
                  Itens Obrigatórios de Segurança
                </span>

                {[
                  { id: 'pneus', label: '1. Pneus & Calibragem' },
                  { id: 'freios', label: '2. Freios & Pneumático' },
                  { id: 'luzes', label: '3. Faróis & Lanternas' },
                  { id: 'limpeza', label: '4. Limpeza & Bancos' },
                  { id: 'oleo', label: '5. Nível Óleo / Água' },
                  { id: 'extintor', label: '6. Extintor & Tacógrafo' }
                ].map(item => (
                  <div key={item.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700 flex flex-col gap-2 w-full">
                    <span className="text-xs font-bold text-slate-800 dark:text-zinc-200 uppercase">{item.label}</span>
                    <div className="grid grid-cols-3 gap-2 w-full">
                      {(['OK', 'ATENCAO', 'AVARIA'] as const).map(state => (
                        <button
                          key={state}
                          type="button"
                          onClick={() => setChecklistItems(prev => ({ ...prev, [item.id]: state }))}
                          className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-black uppercase transition-all active:scale-95 shadow-xs text-center ${
                            checklistItems[item.id] === state
                              ? state === 'OK' ? 'bg-emerald-600 text-white ring-2 ring-emerald-400/40' : state === 'ATENCAO' ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-400/40' : 'bg-red-600 text-white ring-2 ring-red-400/40'
                              : 'bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300'
                          }`}
                        >
                          {state}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Notes */}
              <div>
                <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 mb-1.5 block">Observações Mecânicas</label>
                <input
                  type="text"
                  placeholder="Ex: Barulho na correia, limpador fraco..."
                  value={inspectionNotes}
                  onChange={(e) => setInspectionNotes(e.target.value)}
                  className="w-full h-12 px-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl text-xs outline-none focus:border-blue-400 placeholder-slate-400 dark:placeholder-zinc-500"
                />
              </div>

              {/* Submit Inspection Button */}
              <button
                type="button"
                onClick={handleSaveInspection}
                disabled={inspectionSaving}
                className="w-full min-h-[50px] py-3.5 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 mt-2"
              >
                {inspectionSaving ? <RefreshCw size={16} className="animate-spin" /> : <ClipboardCheck size={16} />}
                <span>Salvar e Transmitir Vistoria</span>
              </button>
            </div>
          </div>
        )}

        {/* SUBVIEW: ROTAS E ITINERÁRIOS */}
        {activeSubView === 'routes' && (
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-purple-500 p-4 shadow-xl space-y-3.5 animate-in fade-in zoom-in-95 duration-200 text-left">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Map size={18} className="text-purple-500" />
                <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white">Linhas & Itinerários</h3>
              </div>
              <button 
                onClick={() => setActiveSubView('none')} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>

            <div className="relative">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar linha, origem ou destino..."
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                className="w-full h-12 pl-10 pr-3.5 bg-slate-50 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl text-xs outline-none uppercase font-bold focus:border-purple-400 placeholder-slate-400 dark:placeholder-zinc-500"
              />
            </div>

            <div className="max-h-64 overflow-y-auto space-y-2 custom-scrollbar pr-1">
              {routes
                .filter(r => !routeSearch.trim() || matchesNormalizedSearch(routeSearch, r.prefixo_linha, r.code, r.name, r.origin, r.destination, r.via1, r.via2, r.via3, ...(r.stops || [])))
                .map(r => (
                  <div key={r.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black bg-purple-500/15 text-purple-600 dark:text-purple-400 px-2 py-0.5 rounded-md uppercase">
                        {r.code || 'LINHA'}
                      </span>
                      <span className="text-xs font-bold text-slate-600 dark:text-zinc-300 uppercase">
                        Tarifa: R$ {formatFixed(toNum(r.price) || 4.5)}
                      </span>
                    </div>
                    <p className="text-xs font-black uppercase text-slate-900 dark:text-white mt-1.5 leading-snug">
                      {r.origin} ➔ {r.destination}
                    </p>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* SUBVIEW: NOTICES */}
        {activeSubView === 'notices' && (
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border-2 border-amber-500 p-4 shadow-xl space-y-3.5 animate-in fade-in zoom-in-95 duration-200 text-left">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Bell size={18} className="text-amber-500" />
                <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white">Mural de Avisos da Garagem</h3>
              </div>
              <button 
                onClick={() => setActiveSubView('none')} 
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center active:scale-90"
              >
                <X size={16} />
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto space-y-2.5 custom-scrollbar pr-1">
              {notices.map(n => (
                <div key={n.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-800/70 border border-slate-200 dark:border-zinc-700 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase bg-amber-500/20 text-amber-700 dark:text-amber-400 px-2 py-0.5 rounded-md">
                      COMUNICADO
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">{formatDate(n.created_at)}</span>
                  </div>
                  <h4 className="text-xs font-black uppercase text-slate-900 dark:text-white mt-1">{n.title}</h4>
                  <p className="text-xs text-slate-700 dark:text-zinc-200 leading-relaxed">{n.content}</p>
                </div>
              ))}
            </div>
          </div>
        )}

      </div>

      {/* 5. REFINED ERGONOMIC BOTTOM SHORTCUT BAR (Thumb-Friendly, Height 70px) - SEMPRE APARENTE */}
      <div 
        id="tour-mobile-bottom-nav"
        className="w-full h-[70px] bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl border-t border-slate-200/90 dark:border-zinc-800/90 flex items-center justify-around px-3 z-50 shrink-0 shadow-[0_-8px_24px_rgba(0,0,0,0.06)] relative"
      >
        {/* Shortcut 1: Início ou Primeiro tab permitido */}
        {(() => {
          const hasDashboard = isFullAdmin || assignedPerms.has('dashboard');
          const firstAllowed = allAvailableTabs[0];
          const isSlotActive = hasDashboard 
            ? activeTab === 'dashboard' && activeSubView === 'none' && !activeFullView
            : (firstAllowed ? (activeTab === firstAllowed.id || activeFullView === firstAllowed.id) : false);

          const handleClick = () => {
            if (!isFullAdmin && isClockedIn === false) {
              addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
              setActiveTab('timetracking');
              setActiveSubView('none');
              setActiveFullView(null);
              return;
            }
            if (hasDashboard) {
              setActiveTab('dashboard');
              setActiveSubView('none');
              setActiveFullView(null);
            } else if (firstAllowed) {
              firstAllowed.action();
            }
          };

          const label = hasDashboard ? 'Início' : (firstAllowed?.label?.split('/')[0]?.split('&')[0]?.trim() || 'Início');
          const Icon = hasDashboard ? LayoutDashboard : (firstAllowed?.icon || LayoutDashboard);

          return (
            <button
              onClick={handleClick}
              className={`flex flex-col items-center justify-center min-w-[56px] min-h-[50px] rounded-2xl transition-all active:scale-90 ${
                isSlotActive
                  ? 'text-yellow-600 dark:text-yellow-400 font-black' 
                  : 'text-slate-500 dark:text-zinc-400 font-bold'
              }`}
            >
              <div className={`p-1.5 rounded-xl transition-colors ${isSlotActive ? 'bg-yellow-400/20' : 'bg-transparent'}`}>
                <Icon size={22} strokeWidth={isSlotActive ? 2.5 : 2} />
              </div>
              <span className="text-[10px] uppercase tracking-wider mt-0.5 truncate max-w-[62px]">{label}</span>
            </button>
          );
        })()}

        {/* Shortcut 2: Personalized Slot #1 */}
        {(() => {
          const slot = bottomBarSlot1;
          const Icon = slot.icon;
          const isSlotActive = activeTab === slot.id || activeSubView === slot.id || activeFullView === slot.id;
          return (
            <button
              onClick={() => {
                if (!isFullAdmin && isClockedIn === false && slot.id !== 'timetracking' && slot.id !== 'about') {
                  addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
                  setActiveTab('timetracking');
                  setActiveSubView('none');
                  setActiveFullView(null);
                  return;
                }
                slot.action();
              }}
              className={`flex flex-col items-center justify-center min-w-[56px] min-h-[50px] rounded-2xl transition-all active:scale-90 ${
                isSlotActive
                  ? 'text-yellow-600 dark:text-yellow-400 font-black' 
                  : 'text-slate-500 dark:text-zinc-400 font-bold'
              }`}
              title={slot.label}
            >
              <div className={`p-1.5 rounded-xl transition-colors ${isSlotActive ? 'bg-yellow-400/20' : 'bg-transparent'}`}>
                <Icon size={22} strokeWidth={isSlotActive ? 2.5 : 2} />
              </div>
              <span className="text-[10px] uppercase tracking-wider mt-0.5 truncate max-w-[62px]">
                {slot.label.split('/')[0].split('&')[0].trim()}
              </span>
            </button>
          );
        })()}

        {/* Shortcut 3: Central Elevated Primary Action Button - OPERAÇÃO / VIAGEM */}
        <button
          onClick={() => {
            if (!isFullAdmin && isClockedIn === false) {
              addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
              setActiveTab('timetracking');
              setActiveSubView('none');
              setActiveFullView(null);
              return;
            }
            setActiveTab('operations');
            setActiveSubView('none');
            setActiveFullView(null);
          }}
          className="flex flex-col items-center justify-center -translate-y-2.5 z-40 active:scale-95 transition-all group"
          title="Operação e Viagens"
        >
          <div className="w-13 h-13 rounded-2xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 flex items-center justify-center shadow-lg shadow-yellow-400/30 border-2 border-white dark:border-zinc-900 group-hover:scale-105 transition-transform">
            <Bus size={24} strokeWidth={2.5} />
          </div>
          <span className="text-[9px] font-black uppercase tracking-wider text-slate-800 dark:text-zinc-200 mt-1">
            Operação
          </span>
        </button>

        {/* Shortcut 4: Personalized Slot #2 */}
        {(() => {
          const slot = bottomBarSlot2;
          const Icon = slot.icon;
          const isSlotActive = activeTab === slot.id || activeSubView === slot.id || activeFullView === slot.id;
          return (
            <button
              onClick={() => {
                if (!isFullAdmin && isClockedIn === false && slot.id !== 'timetracking' && slot.id !== 'about') {
                  addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
                  setActiveTab('timetracking');
                  setActiveSubView('none');
                  setActiveFullView(null);
                  return;
                }
                slot.action();
              }}
              className={`flex flex-col items-center justify-center min-w-[56px] min-h-[50px] rounded-2xl transition-all active:scale-90 ${
                isSlotActive
                  ? 'text-yellow-600 dark:text-yellow-400 font-black' 
                  : 'text-slate-500 dark:text-zinc-400 font-bold'
              }`}
              title={slot.label}
            >
              <div className={`p-1.5 rounded-xl transition-colors ${isSlotActive ? 'bg-yellow-400/20' : 'bg-transparent'}`}>
                <Icon size={22} strokeWidth={isSlotActive ? 2.5 : 2} />
              </div>
              <span className="text-[10px] uppercase tracking-wider mt-0.5 truncate max-w-[62px]">
                {slot.label.split('/')[0].split('&')[0].trim()}
              </span>
            </button>
          );
        })()}

        {/* Shortcut 5: Menu Hamburger / Mais (Abre todas as abas) */}
        <button
          onClick={() => setIsHamburgerOpen(true)}
          className="flex flex-col items-center justify-center min-w-[56px] min-h-[50px] rounded-2xl text-slate-500 dark:text-zinc-400 font-bold hover:text-yellow-500 active:scale-90 transition-all"
          title="Todas as Abas do Sistema"
        >
          <div className="p-1.5 rounded-xl bg-transparent">
            <Menu size={22} strokeWidth={2} />
          </div>
          <span className="text-[10px] uppercase tracking-wider mt-0.5">Mais</span>
        </button>

      </div>

      {/* 6. SLIDE-UP HAMBURGER DRAWER - DISPLAYS ALL PERMITTED TABS (Requested explicitly) */}
      {isHamburgerOpen && (
        <div className="absolute top-0 left-0 right-0 bottom-[70px] z-50 flex flex-col justify-end">
          {/* Backdrop */}
          <div 
            onClick={() => setIsHamburgerOpen(false)}
            className="absolute inset-0 bg-slate-950/70 dark:bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
          />

          {/* Drawer Content with gesture swipe-down to dismiss */}
          <motion.div 
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.6 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 80 || info.velocity.y > 250) {
                setIsHamburgerOpen(false);
              }
            }}
            className="relative w-full max-h-[88%] bg-white dark:bg-black rounded-t-[36px] border-t-2 border-yellow-400 p-4 sm:p-5 shadow-2xl flex flex-col z-10 text-left select-none"
          >
            {/* Grab Bar & Gesture Dismiss Hint */}
            <div className="w-12 h-1.5 bg-slate-300 dark:bg-zinc-700 rounded-full mx-auto mb-1 cursor-grab active:cursor-grabbing" />
            <span className="text-[9px] text-slate-400 dark:text-zinc-500 font-bold block text-center mb-1">
              Deslize para baixo para fechar ▾
            </span>

            {/* Drawer Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-zinc-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-yellow-400 text-slate-950 font-black flex items-center justify-center text-sm shadow-sm shrink-0">
                  {currentUser?.name?.charAt(0) || 'U'}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black uppercase text-slate-900 dark:text-white leading-tight truncate">
                    {currentUser?.name || 'Operador de Campo'}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-xs text-yellow-600 dark:text-yellow-400 font-bold uppercase truncate">
                      {currentUser?.job_title || currentUser?.role || 'Motorista'}
                    </span>
                    <span className="text-[10px] font-bold text-slate-400 dark:text-zinc-500 shrink-0">
                      • {allAvailableTabs.length} abas liberadas
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons in Drawer Header: Tour, Sun/Moon for Design e Cores, Atalhos & Close */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => {
                    setIsHamburgerOpen(false);
                    startMobileGuidedTour();
                  }}
                  className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-900 text-yellow-600 dark:text-yellow-400 hover:bg-yellow-400/20 flex items-center justify-center active:scale-90 transition-all border border-slate-200 dark:border-zinc-700"
                  title="Tour Guiado de Boas-Vindas Mobile"
                >
                  <Sparkles size={15} />
                </button>

                <button
                  onClick={() => setShowThemeModal(true)}
                  className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-900 text-slate-700 dark:text-yellow-400 hover:bg-yellow-400/20 flex items-center justify-center active:scale-90 transition-all border border-slate-200 dark:border-zinc-700"
                  title="Design e Cores (Ajustar Tema, Cores e Alto Contraste)"
                >
                  {themeMode === 'light' ? <Moon size={15} /> : <Sun size={15} className="text-yellow-400" />}
                </button>

                <button
                  onClick={() => { setIsEditingShortcuts(true); setIsHamburgerOpen(false); }}
                  className="h-8 px-1.5 rounded-lg bg-yellow-400/15 text-yellow-700 dark:text-yellow-400 border border-yellow-400/40 text-[9px] font-black uppercase tracking-wider flex items-center gap-1 active:scale-95 transition-all"
                  title="Personalizar Atalhos de Campo"
                >
                  <SlidersHorizontal size={11} />
                  <span>Atalhos</span>
                </button>

                <button
                  onClick={() => setIsHamburgerOpen(false)}
                  className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-900 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center active:scale-90 border border-slate-200 dark:border-zinc-700"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Quick Search inside Drawer */}
            <div className="relative my-2.5 shrink-0">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={`Buscar entre todas as ${allAvailableTabs.length} abas liberadas...`}
                value={tabsSearchQuery}
                onChange={(e) => setTabsSearchQuery(e.target.value)}
                className="w-full h-10 pl-9 pr-8 text-xs bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-2xl outline-none focus:border-yellow-400 text-slate-900 dark:text-white"
              />
              {tabsSearchQuery && (
                <button
                  type="button"
                  onClick={() => setTabsSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white text-xs"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-none text-[10px] font-black uppercase shrink-0">
              {['TODAS', 'Operação', 'Frota', 'RH & Pessoal', 'Gestão', 'Vendas', 'Atendimento', 'Comunicação', 'Sistema', 'Ajuda'].map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveTabCategory(cat)}
                  className={`px-2.5 py-1 rounded-xl shrink-0 transition-all ${
                    activeTabCategory === cat 
                      ? 'bg-yellow-400 text-slate-950 font-black shadow-xs' 
                      : 'bg-slate-100 dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* List of ALL Available Tabs in the System */}
            <div className="flex-1 overflow-y-auto py-1 space-y-2 custom-scrollbar pr-1">
              {allAvailableTabs
                .filter(tab => {
                  if (activeTabCategory !== 'TODAS' && (tab as any).category !== activeTabCategory) {
                    return false;
                  }
                  if (!tabsSearchQuery.trim()) return true;
                  return matchesNormalizedSearch(tabsSearchQuery, tab.label, tab.description);
                })
                .map((tab) => {
                  const Icon = tab.icon;
                  const isLocked = !isFullAdmin && isClockedIn === false && tab.id !== 'timetracking' && tab.id !== 'about';

                  return (
                    <button
                      key={tab.id}
                      onClick={() => {
                        if (isLocked) {
                          addToast('Bata o ponto no Ponto Eletrônico primeiro para liberar as abas de trabalho!', 'warning');
                          setActiveTab('timetracking');
                          setActiveFullView(null);
                          setIsHamburgerOpen(false);
                          return;
                        }
                        tab.action();
                      }}
                      className={`w-full min-h-[52px] p-3 rounded-2xl flex items-center justify-between border active:scale-98 transition-all group ${
                        isLocked
                          ? 'opacity-40 grayscale cursor-not-allowed bg-slate-100/50 dark:bg-zinc-900/50 border-slate-200/50 dark:border-zinc-800/50'
                          : 'bg-slate-50/80 dark:bg-zinc-900/80 hover:bg-yellow-400/15 dark:hover:bg-yellow-400/15 border-slate-200/80 dark:border-zinc-800'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isLocked ? 'bg-slate-200 dark:bg-zinc-800 text-slate-400' : tab.color}`}>
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0 text-left">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-black uppercase text-slate-900 dark:text-white truncate">{tab.label}</p>
                            {(tab as any).category && (
                              <span className="text-[9px] font-bold text-slate-400 dark:text-zinc-500 uppercase">
                                • {(tab as any).category}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">{tab.description}</p>
                        </div>
                      </div>
                      {isLocked ? (
                        <Lock size={15} className="text-slate-400 shrink-0 ml-2" />
                      ) : (
                        <ChevronRight size={16} className="text-slate-400 group-hover:text-yellow-500 group-hover:translate-x-0.5 transition-all shrink-0 ml-2" />
                      )}
                    </button>
                  );
                })}
            </div>

            {/* Drawer Bottom Actions: Shortcuts and Logout (Vertical Layout) */}
            <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 flex flex-col gap-2 w-full shrink-0">
              <button
                onClick={() => { setIsEditingShortcuts(true); setIsHamburgerOpen(false); }}
                className="w-full min-h-[48px] py-2.5 px-3 rounded-2xl bg-yellow-400/20 dark:bg-yellow-400/15 text-yellow-700 dark:text-yellow-400 border border-yellow-400/40 text-xs font-black uppercase flex items-center justify-center gap-2 active:scale-95 transition-all"
              >
                <SlidersHorizontal size={16} />
                <span>Editar Ações Rápidas</span>
              </button>

              <button
                onClick={onLogout}
                className="w-full min-h-[48px] py-2.5 px-3 rounded-2xl bg-red-50 dark:bg-red-950/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/40 text-xs font-black uppercase flex items-center justify-center gap-2 active:scale-95 transition-all shrink-0"
              >
                <LogOut size={16} />
                <span>Desconectar</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* 6.1 FULL SYSTEM VIEW EMBEDDED MODAL (Allows viewing ANY system tab inside mobile 412x732) - Barra inferior visível */}
      {activeFullView && (
        <div className="absolute top-0 left-0 right-0 bottom-[70px] z-40 bg-white dark:bg-black flex flex-col animate-in fade-in duration-200">
          {/* Header for Full View */}
          <div className="w-full px-3 py-2.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 shrink-0 shadow-md">
            <button
              type="button"
              onClick={() => setActiveFullView(null)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-yellow-400 text-slate-950 font-black text-xs uppercase tracking-wider active:scale-95 transition-all shadow-xs"
            >
              <ArrowLeft size={14} />
              <span>Voltar</span>
            </button>

            <span className="text-xs font-black uppercase text-yellow-400 truncate max-w-[190px] px-2">
              {allAvailableTabs.find(t => t.id === activeFullView)?.label || activeFullView}
            </span>

            <button
              type="button"
              onClick={() => setShowThemeModal(true)}
              className="w-8 h-8 rounded-xl bg-slate-800 text-yellow-400 flex items-center justify-center active:scale-90"
              title="Design e Cores"
            >
              {themeMode === 'light' ? <Moon size={16} /> : <Sun size={16} className="text-yellow-400" />}
            </button>
          </div>

          {/* Full View Content */}
          <div className="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar p-2 sm:p-3 w-full">
            {renderFullView ? (
              <div className="w-full min-w-0">
                {renderFullView(activeFullView)}
              </div>
            ) : (
              <div className="p-4 bg-slate-50 dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800 text-center space-y-2 mt-4">
                <p className="text-xs font-black uppercase text-slate-900 dark:text-white">
                  {allAvailableTabs.find(t => t.id === activeFullView)?.label}
                </p>
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  {allAvailableTabs.find(t => t.id === activeFullView)?.description}
                </p>
                <button
                  onClick={onSwitchToDesktop}
                  className="mt-3 px-4 py-2 bg-yellow-400 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider"
                >
                  Abrir no Computador
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 7. POP-UP DESIGN E CORES (Requested explicitly) */}
      <ThemeDesignModal
        isOpen={showThemeModal}
        onClose={() => setShowThemeModal(false)}
        themeMode={themeMode}
        onChangeThemeMode={onChangeThemeMode}
        systemSettings={systemSettings}
        onUpdateSettings={onUpdateSettings}
      />

    </div>
  );
};

export default MobileSystemView;
