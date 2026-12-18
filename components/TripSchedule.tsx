import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Trip, BusRoute, User, Vehicle, TripStatus, TicketSale, UserFine, Company, Inspection } from '../types';
import { Clock, User as UserIcon, Bus, ArrowRight, Pencil, Plus, X, Save, Trash2, Calendar, Search, CheckCircle2, DollarSign, Users, Loader2, ShieldCheck, Copy, AlertTriangle, List, ShieldAlert, UserCheck, PlayCircle, Ticket, Hash, Printer, Ban, FileText, Info } from 'lucide-react';
import { db, generateUUID } from '../services/database';
import { toNum, formatFixed } from '../utils/number';
import { collectMissingFields } from '../utils/validation';
import { matchesNormalizedSearch, buildSearchText } from '../utils/search';
import { SearchableSelect } from './SearchableSelect';

interface TripScheduleProps {
  trips: Trip[];
  routes: BusRoute[];
  drivers: User[];
  vehicles: Vehicle[];
  companies?: Company[];
  currentUser: User | null;
  onAddTrip: (trip: Trip) => void | Promise<any>;
  onUpdateTrip: (trip: Partial<Trip> & { id: string }) => void | Promise<any>;
  onDeleteTrip: (id: string) => void | Promise<any>;
  onSendSMS: (driverId: string, message: string) => void;
  addToast: (message: string, type?: 'success' | 'error' | 'warning') => void;
  userFines?: UserFine[];
  inspections?: Inspection[];
}

const TripSchedule: React.FC<TripScheduleProps> = ({ 
  trips = [], 
  routes = [], 
  drivers = [], 
  vehicles = [], 
  companies = [],
  currentUser, 
  onAddTrip, 
  onUpdateTrip, 
  onDeleteTrip,
  onSendSMS,
  addToast,
  userFines = [],
  inspections = []
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [smsModal, setSmsModal] = useState<Trip | null>(null);
  const [smsMessage, setSmsMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isModalOpen) {
      setErrors(new Set());
      setFormError(null);
    }
  }, [isModalOpen]);
  
  const getLocalDate = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const [filterDate, setFilterDate] = useState<string>(getLocalDate());
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRouteId, setFilterRouteId] = useState('');
  const [filterDirection, setFilterDirection] = useState<'IDA' | 'VOLTA' | ''>('');
  const [filterCompanyId, setFilterCompanyId] = useState<string>('');
  const [ignoreCompanyFilter, setIgnoreCompanyFilter] = useState(false);
  const [formData, setFormData] = useState<any>({
    selectedTimes: [] as { time: string; direction: 'IDA' | 'VOLTA' }[]
  });
  const [duplicateModal, setDuplicateModal] = useState<Trip | null>(null);
  const [turnstileModal, setTurnstileModal] = useState<{ trip: Trip; mode: 'start' | 'end' } | null>(null);
  const [turnstileValue, setTurnstileValue] = useState<number | ''>('');
  const [closureModal, setClosureModal] = useState<{ trip: Trip; paxCount: number; revenue: number } | null>(null);
  const [activeDropdown, setActiveDropdown] = useState<'route' | 'bus' | 'fiscal' | 'driver' | 'conductor' | null>(null);

  const routeRef = useRef<HTMLDivElement>(null);
  const busRef = useRef<HTMLDivElement>(null);
  const fiscalRef = useRef<HTMLDivElement>(null);
  const driverRef = useRef<HTMLDivElement>(null);
  const conductorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (activeDropdown === 'route' && routeRef.current && !routeRef.current.contains(target)) {
        setActiveDropdown(null);
      }
      if (activeDropdown === 'bus' && busRef.current && !busRef.current.contains(target)) {
        setActiveDropdown(null);
      }
      if (activeDropdown === 'fiscal' && fiscalRef.current && !fiscalRef.current.contains(target)) {
        setActiveDropdown(null);
      }
      if (activeDropdown === 'driver' && driverRef.current && !driverRef.current.contains(target)) {
        setActiveDropdown(null);
      }
      if (activeDropdown === 'conductor' && conductorRef.current && !conductorRef.current.contains(target)) {
        setActiveDropdown(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [activeDropdown]);

  useEffect(() => {
    const handleCloseAll = () => {
      setIsModalOpen(false);
      setSmsModal(null);
      setDuplicateModal(null);
      setTurnstileModal(null);
      setClosureModal(null);
      setDeletingId(null);
    };
    window.addEventListener('close-all-modals', handleCloseAll);

    // Assinatura em tempo real para sincronização entre dispositivos
    const sub = db.subscribeTables(['trips', 'routes', 'users', 'vehicles', 'inspections'], () => {
      window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
    });

    return () => {
      window.removeEventListener('close-all-modals', handleCloseAll);
      sub.unsubscribe();
    };
  }, []);

  const isOperationalRole = currentUser?.role === 'DRIVER' || currentUser?.role === 'CONDUCTOR' || currentUser?.role === 'FISCAL';

  const userRoleUpper = (currentUser?.role || '').toUpperCase();
  const userJobUpper = (currentUser?.job_title || '').toUpperCase();
  const isFullAdmin = currentUser?.is_full_admin || userRoleUpper === 'ADMIN' || userJobUpper.includes('ADMINISTRADOR') || userJobUpper.includes('ADMIN');
  const isGerente = userRoleUpper === 'GERENTE' || userJobUpper.includes('GERENTE');
  const isSupervisor = userRoleUpper === 'SUPERVISOR' || userJobUpper.includes('SUPERVISOR');
  const isFiscal = userRoleUpper === 'FISCAL' || userJobUpper.includes('FISCAL');

  const canManageTrips = isFullAdmin || isGerente || isSupervisor || isFiscal;

  // Sincronização e filtro de colaboradores por papéis
  const availableFiscals = useMemo(() => drivers.filter(d => 
    d.role === 'FISCAL' || 
    d.role === 'ADMIN' || 
    (d.job_title || '').toLowerCase().includes('fiscal')
  ), [drivers]);

  const availableDrivers = useMemo(() => drivers.filter(d => 
    d.role === 'DRIVER' || 
    d.role === 'ADMIN' || 
    (d.job_title || '').toLowerCase().includes('motorista')
  ), [drivers]);

  const availableConductors = useMemo(() => drivers.filter(d => 
    d.role === 'CONDUCTOR' || 
    d.role === 'ADMIN' || 
    (d.job_title || '').toLowerCase().includes('cobrador')
  ), [drivers]);

  // Filtros de rotas, veículos e colaboradores com base na empresa selecionada
  const modalRoutes = useMemo(() => {
    const targetCompanyId = formData.company_id || filterCompanyId;
    const shouldIgnore = formData.ignore_company_filter ?? ignoreCompanyFilter;
    if (!targetCompanyId || shouldIgnore) return routes;
    return routes.filter(r => r.company_id === targetCompanyId);
  }, [routes, filterCompanyId, ignoreCompanyFilter, formData.company_id, formData.ignore_company_filter]);

  const INSPECTION_VALIDITY_DAYS = 180;

  const getVehicleInspectionStatus = useCallback((veh: Vehicle, referenceDateStr?: string): {
    allowed: boolean;
    reason: string;
    dateLabel?: string;
    statusLabel?: string;
  } => {
    const matching = inspections
      .filter((i) => i.vehicle_id === veh.id || (i as any).bus_number === veh.prefix)
      .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

    const latestRecord = matching[0];
    const latestStatus = String(
      latestRecord?.status || (veh as any).inspection_status || ''
    ).toUpperCase().trim();
    const latestDateRaw = latestRecord?.date || veh.last_inspection || '';

    if (latestStatus === 'REPROVADO') {
      return {
        allowed: false,
        reason: 'Vistoria REPROVADA',
        statusLabel: 'REPROVADO',
        dateLabel: latestDateRaw || undefined
      };
    }

    if (!latestDateRaw || !String(latestDateRaw).trim()) {
      return {
        allowed: false,
        reason: 'Sem vistoria registrada',
        statusLabel: 'PENDENTE'
      };
    }

    const parsedDate = new Date(
      String(latestDateRaw).length === 10 ? `${latestDateRaw}T12:00:00` : latestDateRaw
    );
    if (isNaN(parsedDate.getTime())) {
      return {
        allowed: false,
        reason: 'Data de vistoria inválida',
        statusLabel: 'INVÁLIDA'
      };
    }

    const refDate = referenceDateStr
      ? new Date(referenceDateStr.length === 10 ? `${referenceDateStr}T12:00:00` : referenceDateStr)
      : new Date();
    const validRef = isNaN(refDate.getTime()) ? new Date() : refDate;
    const diffDays = Math.floor((validRef.getTime() - parsedDate.getTime()) / (1000 * 60 * 60 * 24));

    const formattedDate = `${String(parsedDate.getDate()).padStart(2, '0')}/${String(parsedDate.getMonth() + 1).padStart(2, '0')}/${parsedDate.getFullYear()}`;

    if (diffDays > INSPECTION_VALIDITY_DAYS) {
      return {
        allowed: false,
        reason: `Vistoria vencida há ${diffDays - INSPECTION_VALIDITY_DAYS} dia(s) (${formattedDate})`,
        statusLabel: 'VENCIDA',
        dateLabel: formattedDate
      };
    }

    return {
      allowed: true,
      reason: 'Vistoria em dia',
      statusLabel: latestStatus === 'RESTRICAO' || latestStatus === 'APROVADO_OBS' ? 'EM DIA (C/ OBS)' : 'EM DIA',
      dateLabel: formattedDate
    };
  }, [inspections]);

  const modalVehicles = useMemo(() => {
    const targetCompanyId = formData.company_id || filterCompanyId;
    const shouldIgnore = formData.ignore_company_filter ?? ignoreCompanyFilter;
    if (!targetCompanyId || shouldIgnore) return vehicles;
    
    const targetCompany = companies.find(c => c.id === targetCompanyId);
    return vehicles.filter(v => 
      v.company_id === targetCompanyId || 
      (v.company_name && targetCompany && v.company_name === targetCompany.name)
    );
  }, [vehicles, filterCompanyId, ignoreCompanyFilter, formData.company_id, formData.ignore_company_filter, companies]);

  const modalDrivers = useMemo(() => {
    const targetCompanyId = formData.company_id || filterCompanyId;
    const shouldIgnore = formData.ignore_company_filter ?? ignoreCompanyFilter;
    if (!targetCompanyId || shouldIgnore) return availableDrivers;
    return availableDrivers.filter(d => d.company_id === targetCompanyId);
  }, [availableDrivers, filterCompanyId, ignoreCompanyFilter, formData.company_id, formData.ignore_company_filter]);

  const modalFiscals = useMemo(() => {
    const targetCompanyId = formData.company_id || filterCompanyId;
    const shouldIgnore = formData.ignore_company_filter ?? ignoreCompanyFilter;
    if (!targetCompanyId || shouldIgnore) return availableFiscals;
    return availableFiscals.filter(f => f.company_id === targetCompanyId);
  }, [availableFiscals, filterCompanyId, ignoreCompanyFilter, formData.company_id, formData.ignore_company_filter]);

  const modalConductors = useMemo(() => {
    const targetCompanyId = formData.company_id || filterCompanyId;
    const shouldIgnore = formData.ignore_company_filter ?? ignoreCompanyFilter;
    if (!targetCompanyId || shouldIgnore) return availableConductors;
    return availableConductors.filter(c => c.company_id === targetCompanyId);
  }, [availableConductors, filterCompanyId, ignoreCompanyFilter, formData.company_id, formData.ignore_company_filter]);

  const selectedRoute = useMemo(() => routes.find(r => r.id === formData.route_id), [formData.route_id, routes]);

  const availableScheduledTimes = useMemo(() => {
    if (!selectedRoute || !formData.trip_date || !selectedRoute.schedule) return [];
    const dateObj = new Date(formData.trip_date + 'T12:00:00');
    const day = dateObj.getDay();
    let times: { time: string; direction: 'IDA' | 'VOLTA' }[] = [];
    
    if (day === 0) times = [...(selectedRoute.schedule.sunday || [])];
    else if (day === 6) times = [...(selectedRoute.schedule.saturday || [])];
    else times = [...(selectedRoute.schedule.weekdays || [])];

    if (formData.direction) {
        times = times.filter(t => !t.direction || t.direction.toUpperCase() === formData.direction.toUpperCase());
    }

    return times.sort((a,b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
  }, [selectedRoute, formData.trip_date, formData.direction]);

  const handleToggleTime = (time: string, direction: 'IDA' | 'VOLTA') => {
      const currentSelected = formData.selectedTimes || [];
      const index = currentSelected.findIndex((t: any) => t.time === time && t.direction === direction);
      
      if (index > -1) {
          setFormData({ 
              ...formData, 
              selectedTimes: currentSelected.filter((_: any, i: number) => i !== index)
          });
      } else {
          setFormData({ 
              ...formData, 
              selectedTimes: [...currentSelected, { time, direction }]
          });
      }
  };

  const handleSave = async () => {
      if (!canManageTrips) {
          addToast("Acesso negado: Apenas Fiscal, Supervisor, Gerente e Administrador podem alterar dados das escalas de viagens.", "error");
          return;
      }
      const selectedTimes = formData.selectedTimes || [];
      const hasManualTime = formData.departure_time && formData.departure_time.trim().length > 0 && formData.departure_time !== '00:00';
      
      const timesToRegister: { time: string; direction: 'IDA' | 'VOLTA' }[] = [...selectedTimes];
      if (hasManualTime && !timesToRegister.some(t => t.time === formData.departure_time.trim())) {
          timesToRegister.push({ time: formData.departure_time.trim(), direction: (formData.direction as any) || 'IDA' });
      }

      const result = collectMissingFields([
          { key: 'trip_date', label: 'Data da Operação', valid: !!formData.trip_date?.trim() },
          { key: 'route_id', label: 'Itinerário (Linha)', valid: !!formData.route_id?.trim() },
          { key: 'times', label: 'Horário da Partida', valid: timesToRegister.length > 0 },
          { key: 'bus_number', label: 'Veículo', valid: !!formData.bus_number?.trim() },
          ...(availableFiscals.length > 0 ? [{ key: 'fiscal_id', label: 'Fiscal Responsável', valid: !!formData.fiscal_id?.trim() }] : []),
          { key: 'driver_id', label: 'Motorista', valid: !!formData.driver_id?.trim() },
      ]);

      if (!result.isValid) {
          setErrors(result.errors);
          const msg = `Preencha todos os campos obrigatórios: ${result.missingLabels.join(', ')}.`;
          setFormError(msg);
          addToast(msg, "error");
          return;
      }

      setErrors(new Set());
      setFormError(null);

      // Trava estrita de Vistoria em Dia
      if (formData.bus_number) {
          const vehObj = vehicles.find(v => v.prefix === formData.bus_number || v.bus_number === formData.bus_number);
          if (!vehObj) {
              const msg = `Veículo #${formData.bus_number} não localizado no cadastro da frota.`;
              setErrors(new Set(['bus_number']));
              setFormError(msg);
              addToast(msg, "error");
              return;
          }
          const inspCheck = getVehicleInspectionStatus(vehObj, formData.trip_date);
          if (!inspCheck.allowed) {
              const msg = `BLOQUEIO DE SEGURANÇA: O veículo #${formData.bus_number} não pode ser escalado (${inspCheck.reason}). Regularize a vistoria antes de prosseguir.`;
              setErrors(new Set(['bus_number']));
              setFormError(msg);
              addToast(msg, "error");
              return;
          }
      }
      
      const driver = drivers.find(d => d.id === formData.driver_id) || availableDrivers.find(d => d.id === formData.driver_id);
      
      // Trava de Descanso (11h)
      if (driver && !editingId) {
          const lastTrip = trips
            .filter(t => t.driver_id === driver.id && t.finished)
            .sort((a,b) => new Date(b.created_at || '').getTime() - new Date(a.created_at || '').getTime())[0];
          
          if (lastTrip && lastTrip.actual_end_time) {
              const lastEnd = new Date(lastTrip.actual_end_time).getTime();
              const currentStart = new Date(formData.trip_date + 'T' + timesToRegister[0].time).getTime();
              const restHours = (currentStart - lastEnd) / (1000 * 60 * 60);
              
              if (restHours < 11 && restHours >= 0) {
                  addToast(`SEGURANÇA: Motorista ${driver.full_name || driver.name} ainda está em período de descanso (${formatFixed(restHours, 1)}h/11h).`, "warning");
              }
          }
      }

      // Trava de Pontos na CNH
      if (driver) {
          const points = userFines
            .filter(f => f.user_id === driver.id && f.status !== 'RECURSO')
            .reduce((acc, f) => acc + (f.points || 0), 0);
          
          if (driver.cnh_limit && points >= driver.cnh_limit) {
              addToast(`MOTORISTA BLOQUEADO: Limite de pontos na CNH atingido (${points}/${driver.cnh_limit} pts).`, "error");
              return;
          }
      }

      const fiscal = drivers.find(f => f.id === formData.fiscal_id) || availableFiscals.find(f => f.id === formData.fiscal_id);
      const conductor = formData.conductor_id ? (drivers.find(c => c.id === formData.conductor_id) || availableConductors.find(c => c.id === formData.conductor_id)) : null;
      const route = routes.find(r => r.id === formData.route_id);
      const route_type = route ? route.route_type : 'URBANO';
      const trip_type = route_type === 'URBANO' ? 'Urbano' : 'Rodoviário';

      const resolvedDriverName = driver?.full_name || driver?.name || formData.driver_name || (formData.driver_id ? 'Motorista' : 'Desconhecido');
      const resolvedFiscalName = fiscal?.full_name || fiscal?.name || formData.fiscal_name || (formData.fiscal_id ? 'Fiscal' : 'Não atribuído');
      const resolvedConductorName = conductor ? (conductor.full_name || conductor.name || formData.conductor_name || 'Cobrador') : undefined;

      setIsSaving(true);
      try {
        if (editingId) {
            const time = timesToRegister[0];
            const updatePayload: Partial<Trip> & { id: string } = {
              id: editingId,
              route_id: formData.route_id,
              driver_id: formData.driver_id || undefined,
              driver_name: resolvedDriverName,
              fiscal_id: formData.fiscal_id || undefined,
              fiscal_name: resolvedFiscalName,
              conductor_id: formData.conductor_id || undefined,
              conductor_name: resolvedConductorName,
              bus_number: formData.bus_number,
              departure_time: time.time,
              direction: time.direction || 'IDA',
              trip_date: formData.trip_date,
              trip_type: trip_type as any
            };
            
            await onUpdateTrip(updatePayload);
            const msg = `ALTERAÇÃO URGENTE: Sua viagem de ${formData.trip_date} às ${time.time} (${route?.origin} x ${route?.destination}) foi alterada. Verifique o sistema.`;
            onSendSMS(formData.driver_id, msg);
            addToast("Viagem atualizada com sucesso!", "success");
        } else {
            for (let i = 0; i < timesToRegister.length; i++) {
              const slot = timesToRegister[i];
              const newId = generateUUID();
              const newTripPayload: Trip = { 
                id: newId,
                route_id: formData.route_id,
                driver_id: formData.driver_id || undefined,
                driver_name: resolvedDriverName,
                fiscal_id: formData.fiscal_id || undefined,
                fiscal_name: resolvedFiscalName,
                conductor_id: formData.conductor_id || undefined,
                conductor_name: resolvedConductorName,
                bus_number: formData.bus_number,
                trip_date: formData.trip_date, 
                departure_time: slot.time,
                direction: slot.direction || 'IDA',
                trip_type: trip_type as any,
                status: 'Agendada',
                passengers: formData.passengers && typeof formData.passengers === 'object' ? JSON.stringify(formData.passengers) : (formData.passengers || JSON.stringify({ default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } })),
                finished: false
              };

              await onAddTrip(newTripPayload);

              // Reconciliação de bilhetes pré-venda
              try {
                const allSales = await db.getSales();
                const presaleTickets = allSales.filter(s => 
                  s.is_presale && 
                  s.route_id === formData.route_id && 
                  s.trip_date === formData.trip_date && 
                  s.departure_time === slot.time &&
                  s.direction === (slot.direction || 'IDA')
                );

                if (presaleTickets.length > 0) {
                  const vehicle = vehicles.find(v => v.bus_number === formData.bus_number || v.prefix === formData.bus_number);
                  for (const ticket of presaleTickets) {
                    await db.update('ticket_sales', {
                      ...ticket,
                      trip_id: newId,
                      is_presale: false,
                      vehicle_model: vehicle?.model || '',
                      vehicle_prefix: vehicle?.prefix || ''
                    } as any);
                  }
                }
              } catch (error) {
                console.error("Erro na reconciliação de pré-vendas:", error);
              }

              const msg = `NOVA PROGRAMAÇÃO: Você foi escalado para a viagem de ${formData.trip_date} às ${slot.time} (${route?.origin} x ${route?.destination}).`;
              onSendSMS(formData.driver_id, msg);
            }
            addToast(`${timesToRegister.length} ${timesToRegister.length === 1 ? 'viagem criada' : 'viagens criadas'} com sucesso!`, 'success');
        }
        setIsModalOpen(false);
        window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
      } catch (err: any) {
        console.error("Erro ao salvar programação na nuvem:", err);
        addToast(`Erro ao gravar no Supabase: ${err?.message || 'Falha de conexão'}`, "error");
      } finally {
        setIsSaving(false);
      }
  };

  const handleDuplicateConfirm = async (trip: Trip, mode: 'manual' | 'auto' | 'week') => {
    try {
      if (mode === 'manual') {
        setEditingId(null);
        setFormData({ 
          ...trip, 
          id: undefined, 
          status: 'Agendada', 
          departure_time: trip.departure_time,
          passengers: { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } }
        });
        setDuplicateModal(null);
        setIsModalOpen(true);
      } else if (mode === 'auto') {
        const route = routes.find(r => r.id === trip.route_id);
        const route_type = route ? route.route_type : 'URBANO';
        const trip_type = trip.trip_type || (route_type === 'URBANO' ? 'Urbano' : 'Rodoviário');
        const newTrip: Trip = { 
          ...trip, 
          id: generateUUID(),
          status: 'Agendada' as TripStatus,
          trip_type,
          passengers: typeof trip.passengers === 'object' && trip.passengers !== null ? trip.passengers : { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } },
          actual_start_time: undefined,
          actual_end_time: undefined,
          finished: false
        };
        await onAddTrip(newTrip);
        setDuplicateModal(null);
        addToast("Viagem duplicada com sucesso!", "success");
        window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
      } else if (mode === 'week') {
        const route = routes.find(r => r.id === trip.route_id);
        const route_type = route ? route.route_type : 'URBANO';
        const trip_type = trip.trip_type || (route_type === 'URBANO' ? 'Urbano' : 'Rodoviário');
        const baseDate = new Date(trip.trip_date + 'T12:00:00');
        for (let i = 1; i <= 7; i++) {
          const nextDate = new Date(baseDate);
          nextDate.setDate(baseDate.getDate() + i);
          const dateStr = nextDate.toISOString().split('T')[0];
          
          const newTrip: Trip = { 
            ...trip, 
            id: generateUUID(),
            trip_date: dateStr,
            status: 'Agendada' as TripStatus,
            trip_type,
            passengers: typeof trip.passengers === 'object' && trip.passengers !== null ? trip.passengers : { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } },
            actual_start_time: undefined,
            actual_end_time: undefined,
            finished: false
          };
          await onAddTrip(newTrip);
        }
        setDuplicateModal(null);
        addToast("Viagens replicadas para os próximos 7 dias com sucesso!", "success");
        window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
      }
    } catch (err: any) {
      addToast(err?.message || "Erro ao duplicar viagem", "error");
    }
  };

  const handleTurnstileConfirm = async () => {
    if (!turnstileModal || turnstileValue === '') return;
    
    try {
      const { trip, mode } = turnstileModal;
      const value = Number(turnstileValue);
      
      if (mode === 'start') {
        await onUpdateTrip({ 
          ...trip, 
          status: 'Em Rota', 
          actual_start_time: new Date().toISOString(),
          initial_turnstile: value
        });
        addToast(`Viagem iniciada! Catraca inicial: ${value}`);
      } else {
        const paxCount = value - toNum(trip.initial_turnstile);
        const route = routes.find(r => r.id === trip.route_id);
        const revenue = (paxCount >= 0 ? paxCount : 0) * toNum(route?.price);

        await onUpdateTrip({ 
          ...trip, 
          status: 'Concluída', 
          actual_end_time: new Date().toISOString(),
          final_turnstile: value,
          finished: true
        });
        
        if (currentUser?.role === 'CONDUCTOR') {
            setClosureModal({ trip, paxCount: paxCount >= 0 ? paxCount : 0, revenue });
        } else {
            addToast(`Viagem concluída! Passageiros transportados: ${paxCount >= 0 ? paxCount : 0}`);
        }
      }
      setTurnstileModal(null);
      setTurnstileValue('');
      window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
    } catch (err: any) {
      addToast(err?.message || "Erro ao atualizar status da viagem", "error");
    }
  };

  const filteredTrips = useMemo(() => {
    return (trips || []).filter(t => {
      if (!t.trip_date) return false;
      const tDateOnly = t.trip_date.split('T')[0];
      const matchesDate = tDateOnly === filterDate;
      const driverObj = drivers.find(d => d.id === t.driver_id);
      const vehicleObj = vehicles.find(v => v.prefix === t.bus_number);
      const routeObj = routes.find(r => r.id === t.route_id);
      const matchesSearch = !searchTerm || matchesNormalizedSearch(
        searchTerm,
        t.driver_name,
        driverObj?.full_name,
        driverObj?.name,
        driverObj?.cpf,
        driverObj?.registration_id,
        t.conductor_name,
        t.bus_number,
        vehicleObj?.plate,
        routeObj?.prefixo_linha,
        routeObj?.origin,
        routeObj?.destination,
        routeObj?.name
      );
      const matchesRoute = !filterRouteId || t.route_id === filterRouteId;
      const matchesDirection = !filterDirection || t.direction === filterDirection;
      return matchesDate && matchesSearch && matchesRoute && matchesDirection;
    }).sort((a,b) => {
      const dirA = a.direction || 'IDA';
      const dirB = b.direction || 'IDA';
      if (dirA !== dirB) return dirA.localeCompare(dirB);
      return (a.departure_time || '').localeCompare(b.departure_time || '');
    });
  }, [trips, drivers, vehicles, routes, filterDate, searchTerm, filterRouteId, filterDirection]);

  const displayItems = useMemo(() => {
    if (!filterRouteId) return filteredTrips.map(t => ({ type: 'trip', data: t }));

    const route = routes.find(r => r.id === filterRouteId);
    if (!route) return filteredTrips.map(t => ({ type: 'trip', data: t }));

    const dateObj = new Date(filterDate + 'T12:00:00');
    const day = dateObj.getDay();
    let scheduleTimes: { time: string; direction: 'IDA' | 'VOLTA' }[] = [];
    
    if (day === 0) scheduleTimes = route.schedule?.sunday || [];
    else if (day === 6) scheduleTimes = route.schedule?.saturday || [];
    else scheduleTimes = route.schedule?.weekdays || [];

    if (filterDirection) {
        scheduleTimes = scheduleTimes.filter(t => !t.direction || t.direction.toUpperCase() === filterDirection.toUpperCase());
    }

    const items: any[] = [];
    const usedTrips = new Set<string>();

    scheduleTimes.forEach(slot => {
        const existingTrip = filteredTrips.find(t => 
            t.departure_time === slot.time && 
            t.direction === slot.direction &&
            !usedTrips.has(t.id)
        );

        if (existingTrip) {
            items.push({ type: 'trip', data: existingTrip });
            usedTrips.add(existingTrip.id);
        } else {
            items.push({ type: 'slot', data: slot });
        }
    });

    filteredTrips.forEach(t => {
        if (!usedTrips.has(t.id)) {
            items.push({ type: 'trip', data: t });
        }
    });

    return items.sort((a, b) => {
        const dirA = a.type === 'trip' ? (a.data.direction || 'IDA') : (a.data.direction || 'IDA');
        const dirB = b.type === 'trip' ? (b.data.direction || 'IDA') : (b.data.direction || 'IDA');
        if (dirA !== dirB) return dirA.localeCompare(dirB);

        const timeA = a.type === 'trip' ? a.data.departure_time : a.data.time;
        const timeB = b.type === 'trip' ? b.data.departure_time : b.data.time;
        return (timeA || '').localeCompare(timeB || '');
    });

  }, [filteredTrips, filterRouteId, filterDirection, filterDate, routes]);

  const [isExporting, setIsExporting] = useState(false);

  const handleExportPDF = async () => {
    setIsExporting(true);
    addToast("Gerando relatório em PDF...", "warning");
    try {
      const loadHtml2Pdf = async () => {
        if ((window as any).html2pdf) return (window as any).html2pdf;
        return new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
          script.onload = () => resolve((window as any).html2pdf);
          script.onerror = reject;
          document.head.appendChild(script);
        });
      };

      const html2pdf = await loadHtml2Pdf();

      const tripsToExport = displayItems
        .filter(item => item.type === 'trip')
        .map(item => item.data);

      const formattedDate = filterDate.split('-').reverse().join('/');
      const companyLabel = filterCompanyId 
        ? (companies.find(c => c.id === filterCompanyId)?.nome_fantasia || companies.find(c => c.id === filterCompanyId)?.name || 'Empresa Filtrada') 
        : 'Todas as Empresas';

      const printContainer = document.createElement('div');
      printContainer.style.padding = '30px';
      printContainer.style.fontFamily = '"Helvetica Neue", "Arial", sans-serif';
      printContainer.style.color = '#0f172a';
      printContainer.style.backgroundColor = '#ffffff';

      printContainer.innerHTML = `
        <div style="border-bottom: 4px solid #EAB308; padding-bottom: 15px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center;">
          <div>
            <h1 style="font-size: 20px; font-weight: 900; text-transform: uppercase; letter-spacing: -0.05em; margin: 0; color: #0f172a;">VIALIVRE • GESTÃO DE FROTAS</h1>
            <p style="font-size: 10px; font-weight: 700; text-transform: uppercase; margin: 4px 0 0 0; color: #EAB308;">RELATÓRIO OFICIAL DE ESCALA OPERACIONAL</p>
          </div>
          <div style="text-align: right;">
            <p style="font-size: 10px; font-weight: 800; margin: 0; text-transform: uppercase; color: #475569;">DATA: <span style="color: #0f172a;">${formattedDate}</span></p>
            <p style="font-size: 9px; font-weight: 700; margin: 2px 0 0 0; text-transform: uppercase; color: #64748b;">GRUPO: <span style="color: #0f172a;">${companyLabel}</span></p>
          </div>
        </div>
        
        <div style="margin-bottom: 15px; display: flex; justify-content: space-between; font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">
          <div>TOTAL DE VIAGENS NA ESCALA: <span style="color: #0f172a; font-weight: 900;">${tripsToExport.length}</span></div>
          <div>Gerado em ${new Date().toLocaleString('pt-BR')}</div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 9px; text-align: left;">
          <thead>
            <tr style="background-color: #0f172a; color: #ffffff;">
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 8%;">PARTIDA</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 8%;">SENTIDO</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 28%;">ITINERÁRIO / LINHA</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 10%;">VEÍCULO</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 16%;">MOTORISTA</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 12%;">COBRADOR</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 12%;">FISCAL</th>
              <th style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; text-transform: uppercase; width: 8%;">STATUS</th>
            </tr>
          </thead>
          <tbody>
            ${tripsToExport.map((t, idx) => {
              const route = routes.find(r => r.id === t.route_id);
              const isEven = idx % 2 === 0;
              const bgColor = isEven ? '#f8fafc' : '#ffffff';
              
              const directionStyle = t.direction === 'IDA' 
                ? 'background-color: #d1fae5; color: #065f46; border: 1px solid #a7f3d0;' 
                : 'background-color: #dbeafe; color: #1e40af; border: 1px solid #bfdbfe;';
              
              let statusStyle = '';
              if (t.status === 'Em Rota') statusStyle = 'color: #d97706; font-weight: 900; text-transform: uppercase;';
              else if (t.status === 'Concluída') statusStyle = 'color: #059669; font-weight: 900; text-transform: uppercase;';
              else if (t.status === 'Atrasada') statusStyle = 'color: #dc2626; font-weight: 900; text-transform: uppercase;';
              else statusStyle = 'color: #475569; font-weight: 800; text-transform: uppercase;';

              return `
                <tr style="background-color: ${bgColor};">
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 900; font-family: monospace; font-size: 10px;">${t.departure_time}</td>
                  <td style="padding: 4px 10px; border: 1px solid #cbd5e1; text-align: center;">
                    <span style="${directionStyle} padding: 2px 6px; font-size: 8px; font-weight: 900; border-radius: 4px; display: inline-block;">${t.direction || 'IDA'}</span>
                  </td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 700; color: #1e293b;">${route ? `${route.prefixo_linha} - ${route.origin} x ${route.destination}` : 'Linha Não Cadastrada'}</td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 800; font-family: monospace; color: #0f172a;">VEÍCULO #${t.bus_number}</td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; font-weight: 700; text-transform: uppercase; color: #0f172a;">${t.driver_name || 'NÃO ATRIBUÍDO'}</td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; text-transform: uppercase; color: #475569;">${t.conductor_name || '---'}</td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; text-transform: uppercase; color: #475569;">${t.fiscal_name || '---'}</td>
                  <td style="padding: 8px 10px; border: 1px solid #cbd5e1; ${statusStyle}">${t.status}</td>
                </tr>
              `;
            }).join('')}
            ${tripsToExport.length === 0 ? `
              <tr>
                <td colspan="8" style="padding: 25px; text-align: center; color: #94a3b8; font-weight: bold; font-style: italic; font-size: 11px; border: 1px solid #cbd5e1;">Nenhuma programação cadastrada para esta data ou filtros aplicados.</td>
              </tr>
            ` : ''}
          </tbody>
        </table>

        <div style="margin-top: 30px; border-top: 1px dashed #cbd5e1; padding-top: 15px; text-align: center; color: #94a3b8; font-size: 8px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;">
          VIALIVRE SISTEMA DE MONITORAMENTO DE TRANSPORTE COLETIVO • EXPEDIDO OFICIALMENTE PELO APPLET
        </div>
      `;

      const options = {
        margin: 10,
        filename: `escala_${filterDate}_vialivre.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
      };

      await html2pdf().from(printContainer).set(options).save();
      addToast("Escala exportada em PDF com sucesso!", "success");
    } catch (err) {
      console.error(err);
      addToast("Erro ao exportar a escala.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const scheduledTripsCount = useMemo(
    () => displayItems.filter(item => item.type === 'trip').length,
    [displayItems]
  );
  const openSlotsCount = useMemo(
    () => displayItems.filter(item => item.type === 'slot').length,
    [displayItems]
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-32 transition-colors">
      <div id="tour-trips-header" className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 bg-white dark:bg-zinc-900 p-6 sm:p-8 rounded-[2.5rem] shadow-sm border border-slate-200 dark:border-zinc-700/80 transition-colors">
          <div className="flex-1 w-full">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h2 className="text-3xl font-black text-slate-900 dark:text-white uppercase italic tracking-tighter transition-colors">Escala Diária</h2>
                <p className="text-xs font-semibold text-slate-500 dark:text-zinc-300 tabular-nums">
                  <span>{scheduledTripsCount} {scheduledTripsCount === 1 ? 'viagem escalada' : 'viagens escaladas'}</span>
                  {openSlotsCount > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-2 text-slate-400 dark:text-zinc-500">·</span>
                      <span className="text-amber-700 dark:text-amber-300">{openSlotsCount} {openSlotsCount === 1 ? 'horário livre' : 'horários livres'}</span>
                    </>
                  )}
                </p>
              </div>
              <div id="tour-trips-filters" className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 transition-colors">
                  <div className="col-span-full bg-slate-50 dark:bg-zinc-800/70 p-4 rounded-3xl border border-slate-200 dark:border-zinc-700/80 flex flex-col sm:flex-row gap-4 items-center">
                    <div className="flex-1 w-full">
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-zinc-300 uppercase tracking-wider mb-1.5 ml-1">Filtrar por Empresa</label>
                      <SearchableSelect
                        value={filterCompanyId || ''}
                        onChange={(val) => setFilterCompanyId(val)}
                        buttonClassName="w-full pl-4 pr-3 py-3 bg-white dark:bg-zinc-900 rounded-2xl text-xs font-bold text-slate-900 dark:text-white border border-slate-200 dark:border-zinc-700 shadow-sm outline-none"
                        placeholder="Todas as Empresas"
                        emptyOptionLabel="Todas as Empresas"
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
                    <div className="flex items-center gap-3 px-4 py-3 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm self-stretch sm:self-end">
                      <input 
                        type="checkbox" 
                        id="ignore-company"
                        checked={ignoreCompanyFilter}
                        onChange={e => setIgnoreCompanyFilter(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-zinc-600 text-yellow-400 focus:ring-yellow-400"
                      />
                      <label htmlFor="ignore-company" className="text-xs font-bold uppercase text-slate-700 dark:text-zinc-200 cursor-pointer whitespace-nowrap">Liberar Filtros (Ignorar Empresa)</label>
                    </div>
                  </div>
                  <div className="relative">
                      <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" size={18} />
                      <input type="text" placeholder="Buscar motorista, veículo ou linha..." value={searchTerm || ''} onChange={e => setSearchTerm(e.target.value)} className="w-full pl-12 pr-4 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl text-sm font-bold outline-none text-slate-900 dark:text-white border border-slate-200 dark:border-zinc-700 shadow-inner" />
                  </div>
                  <SearchableSelect
                    value={filterRouteId || ''}
                    onChange={(val) => setFilterRouteId(val)}
                    buttonClassName="w-full h-full pl-4 pr-3 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl text-sm font-bold text-slate-900 dark:text-white border border-slate-200 dark:border-zinc-700 shadow-inner outline-none"
                    placeholder="Todas as Rotas"
                    emptyOptionLabel="Todas as Rotas"
                    searchPlaceholder="Pesquisar linha por código, origem ou destino..."
                    allowClear
                    options={(filterCompanyId && !ignoreCompanyFilter ? routes.filter(r => r.company_id === filterCompanyId) : routes).map(r => ({
                      value: r.id,
                      label: `${r.prefixo_linha} - ${r.origin} x ${r.destination}`,
                      sublabel: r.empresa_autuante || undefined,
                      searchText: buildSearchText(r.prefixo_linha, r.code, r.origin, r.destination, r.empresa_autuante, r.via1, r.via2, r.via3, ...(r.stops || []))
                    }))}
                  />
                  <SearchableSelect
                    value={filterDirection || ''}
                    onChange={(val) => setFilterDirection(val as any)}
                    buttonClassName="w-full h-full pl-4 pr-3 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl text-sm font-bold text-slate-900 dark:text-white border-2 border-yellow-400/70 dark:border-zinc-700 shadow-inner outline-none focus:border-amber-400 transition-all"
                    placeholder="Todos Sentidos"
                    emptyOptionLabel="Todos Sentidos"
                    searchPlaceholder="Pesquisar sentido..."
                    allowClear
                    options={[
                      { value: 'IDA', label: 'IDA' },
                      { value: 'VOLTA', label: 'VOLTA' }
                    ]}
                  />
                  <input id="tour-trips-date-picker" type="date" className="pl-6 pr-4 py-4 bg-slate-50 dark:bg-zinc-900 rounded-2xl text-sm font-bold text-slate-900 dark:text-white border border-slate-200 dark:border-zinc-700 shadow-inner" value={filterDate || ''} onChange={(e) => setFilterDate(e.target.value)} />
              </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto shrink-0">
            <button 
              onClick={handleExportPDF} 
              disabled={isExporting}
              className="px-6 py-4 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 text-white dark:text-slate-950 rounded-2xl font-black uppercase text-xs tracking-wider shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all border border-indigo-700 dark:border-indigo-400 whitespace-nowrap shrink-0"
            >
              {isExporting ? <Loader2 className="animate-spin" size={18} /> : <FileText size={18} />} 
              Exportar Escala
            </button>
            {canManageTrips && (
              <button id="tour-trips-add-btn" onClick={() => { setEditingId(null); setFormData({ trip_date: filterDate, status: 'Agendada', departure_time: '', company_id: filterCompanyId, ignore_company_filter: ignoreCompanyFilter, passengers: { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } } }); setIsModalOpen(true); }} className="px-6 py-4 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-2xl font-black uppercase text-xs tracking-wider shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all border-2 border-slate-900 whitespace-nowrap shrink-0"><Plus size={18} /> Adicionar Programação</button>
            )}
          </div>
      </div>

      <div id="tour-trips-list" className="flex overflow-x-auto pb-6 gap-5 snap-x snap-mandatory md:grid md:grid-cols-1 xl:grid-cols-2 md:overflow-x-visible md:pb-0 md:snap-none custom-scrollbar">
          {displayItems.length === 0 && (
            <div className="col-span-full w-full bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-700/80 p-10 text-center flex flex-col items-center justify-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex items-center justify-center text-slate-500 dark:text-zinc-300">
                <Calendar size={26} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Nenhuma viagem escalada para este filtro</h3>
                <p className="text-xs font-medium text-slate-500 dark:text-zinc-300 mt-1">
                  Ajuste a data, rota ou motorista, ou adicione uma nova programação para {filterDate.split('-').reverse().join('/')}.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 mt-1">
                {(searchTerm || filterRouteId || filterDirection) && (
                  <button
                    onClick={() => { setSearchTerm(''); setFilterRouteId(''); setFilterDirection(''); }}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-100 border border-slate-200 dark:border-zinc-700 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                  >
                    Limpar filtros
                  </button>
                )}
                {canManageTrips && (
                  <button
                    onClick={() => { setEditingId(null); setFormData({ trip_date: filterDate, status: 'Agendada', departure_time: '', company_id: filterCompanyId, ignore_company_filter: ignoreCompanyFilter, passengers: { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } } }); setIsModalOpen(true); }}
                    className="px-4 py-2.5 rounded-xl text-xs font-extrabold bg-yellow-400 hover:bg-yellow-300 text-slate-950 border border-slate-900/20 flex items-center gap-2 transition-colors"
                  >
                    <Plus size={16} /> Nova Programação
                  </button>
                )}
              </div>
            </div>
          )}

          {displayItems.map((item, idx) => {
            if (item.type === 'slot') {
                const slot = item.data;
                return (
                    <div key={`slot-${idx}`} className="min-w-[290px] sm:min-w-[330px] md:min-w-0 snap-center flex-1">
                        <div className="bg-slate-50/90 dark:bg-zinc-900/90 rounded-3xl border-2 border-dashed border-slate-300 dark:border-zinc-600/90 p-5 sm:p-6 flex items-center justify-between gap-4 hover:border-yellow-500 dark:hover:border-yellow-400/80 transition-all h-full">
                            <div className="flex items-center gap-4 min-w-0">
                                <span className="no-glass bg-slate-200/80 dark:bg-zinc-800 text-slate-800 dark:text-yellow-300 border border-slate-300 dark:border-zinc-600 font-mono tabular-nums font-black text-xl px-4 py-3 rounded-2xl shrink-0">{slot.time}</span>
                                <div className="min-w-0">
                                    <span className="text-xs font-extrabold text-slate-700 dark:text-zinc-100 uppercase tracking-wider block mb-1.5">Horário Disponível</span>
                                    <span className={`no-glass inline-flex items-center text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-md border ${
                                      slot.direction === 'IDA'
                                        ? 'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-700/80'
                                        : 'bg-sky-50 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-700/80'
                                    }`}>{slot.direction}</span>
                                </div>
                            </div>
                            {canManageTrips && (
                                <button 
                                    onClick={() => { 
                                        setEditingId(null); 
                                        const isAllCompanies = !filterCompanyId || filterCompanyId === '' || Boolean(ignoreCompanyFilter);
                                        let autoBus = '';
                                        if (!isAllCompanies && filterRouteId) {
                                            const targetCompany = companies.find(c => c.id === filterCompanyId);
                                            const matched = vehicles.find(v => 
                                                (v.route_id === filterRouteId || (v as any).default_route_id === filterRouteId) &&
                                                (v.company_id === filterCompanyId || (v.company_name && targetCompany && v.company_name === targetCompany.name)) &&
                                                v.status === 'ATIVO' &&
                                                getVehicleInspectionStatus(v, filterDate).allowed
                                            ) || vehicles.find(v => 
                                                (v.route_id === filterRouteId || (v as any).default_route_id === filterRouteId) &&
                                                (v.company_id === filterCompanyId || (v.company_name && targetCompany && v.company_name === targetCompany.name)) &&
                                                v.status !== 'INATIVO' &&
                                                getVehicleInspectionStatus(v, filterDate).allowed
                                            );
                                            if (matched) {
                                                autoBus = matched.prefix;
                                            }
                                        }
                                        setFormData({ 
                                            trip_date: filterDate, 
                                            status: 'Agendada', 
                                            departure_time: slot.time, 
                                            direction: slot.direction,
                                            route_id: filterRouteId,
                                            company_id: filterCompanyId || '',
                                            ignore_company_filter: ignoreCompanyFilter,
                                            bus_number: autoBus,
                                            passengers: { default: { pagantes: 0, vale_transporte: 0, imp_card: 0, gratuitos: 0 } } 
                                        }); 
                                        setIsModalOpen(true); 
                                    }} 
                                    title="Escalar neste horário"
                                    aria-label={`Escalar viagem às ${slot.time}`}
                                    className="min-w-[44px] min-h-[44px] p-3 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-xl shadow-md border border-slate-900/20 active:scale-95 transition-all flex items-center justify-center shrink-0"
                                >
                                    <Plus size={20}/>
                                </button>
                            )}
                        </div>
                    </div>
                );
            }

            const trip = item.data;
            const route = routes.find(r => r.id === trip.route_id);
            const hasConductor = Boolean(trip.conductor_name && trip.conductor_name !== 'Não atribuído');

            const statusBadgeClass =
              trip.status === 'Agendada'
                ? 'no-glass bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-100 border border-slate-300 dark:border-zinc-600'
                : trip.status === 'Atrasada'
                  ? 'no-glass bg-red-600 dark:bg-red-900/90 text-white dark:text-red-100 border border-red-400 dark:border-red-500 animate-pulse shadow-sm font-extrabold'
                  : (trip.status === 'Concluída' || trip.status === 'Finalizada')
                    ? 'no-glass bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/80'
                    : 'no-glass bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-600/80';

            const directionLabelClass =
              trip.direction === 'VOLTA'
                ? 'no-glass bg-sky-50 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-700/80'
                : 'no-glass bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/80';

            return (
              <div key={trip.id} className="min-w-[290px] sm:min-w-[330px] md:min-w-0 snap-center flex-1">
                <div className="bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-700/85 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-zinc-500 transition-all group h-full flex flex-col">
                  <div className="p-5 sm:p-6 transition-colors flex-1 flex flex-col gap-4">
                    {/* Cabeçalho do Card: Horário + Linha + Ações */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <span className="no-glass bg-slate-900 dark:bg-black text-yellow-400 dark:text-yellow-300 font-mono tabular-nums font-black text-2xl px-4 py-2.5 rounded-2xl border border-slate-800 dark:border-yellow-400/50 shadow-sm transition-colors shrink-0">
                          {trip.departure_time}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold text-slate-600 dark:text-zinc-300 mb-1">
                            <span className="uppercase tracking-wider text-slate-700 dark:text-yellow-300 font-extrabold">
                              Linha {route?.prefixo_linha || 'S/N'}
                            </span>
                            <span aria-hidden="true" className="text-slate-400 dark:text-zinc-500">·</span>
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${directionLabelClass}`}>
                              {trip.direction || 'IDA'}
                            </span>
                          </div>
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug tracking-tight break-words">
                            {route ? `${route.origin} → ${route.destination}` : 'Itinerário não identificado'}
                          </h3>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 items-center shrink-0">
                           {isOperationalRole && (
                             <>
                               {trip.status === 'Agendada' && (
                                 <button 
                                   onClick={() => {
                                     const r = routes.find(rt => rt.id === trip.route_id);
                                     if (r?.route_type === 'URBANO') {
                                       setTurnstileModal({ trip, mode: 'start' });
                                       setTurnstileValue(trip.initial_turnstile || '');
                                     } else {
                                       onUpdateTrip({ ...trip, status: 'Em Rota', actual_start_time: new Date().toISOString() });
                                       addToast("Viagem iniciada!");
                                     }
                                   }}
                                   className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold uppercase rounded-xl shadow-sm active:scale-95 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                 >
                                   <PlayCircle size={15}/> Iniciar
                                 </button>
                               )}

                               {trip.status === 'Em Rota' && (
                                 <>
                                   <button 
                                     onClick={() => {
                                       const r = routes.find(rt => rt.id === trip.route_id);
                                       if (r?.route_type === 'URBANO') {
                                         setTurnstileModal({ trip, mode: 'end' });
                                         setTurnstileValue(trip.final_turnstile || '');
                                       } else {
                                         onUpdateTrip({ ...trip, status: 'Concluída', actual_end_time: new Date().toISOString(), finished: true });
                                         addToast("Viagem concluída!");
                                       }
                                     }}
                                     className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-extrabold uppercase rounded-xl shadow-sm active:scale-95 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                   >
                                     <CheckCircle2 size={15}/> Finalizar
                                   </button>
                                   <button 
                                      onClick={() => {
                                          const ev = new CustomEvent('change-view', { detail: 'ticketing' }) as any;
                                          ev.metadata = { trip_id: trip.id };
                                          window.dispatchEvent(ev);
                                      }}
                                      className="px-3.5 py-2 bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-[11px] font-extrabold uppercase rounded-xl shadow-sm active:scale-95 flex items-center gap-1.5 border border-slate-900 whitespace-nowrap shrink-0"
                                   >
                                      <Ticket size={15}/> Vender
                                   </button>
                                 </>
                               )}
                             </>
                           )}

                           {canManageTrips && (
                             <>
                               <button 
                                 onClick={() => {
                                   const msg = `ALERTA DE VIAGEM: Sua viagem de ${trip.trip_date} às ${trip.departure_time} (${route?.origin} x ${route?.destination}) está confirmada.`;
                                   setSmsMessage(msg);
                                   setSmsModal(trip);
                                 }} 
                                 title="Enviar Alerta SMS" 
                                 aria-label="Enviar Alerta SMS"
                                 className="no-glass min-w-[40px] min-h-[40px] p-2.5 bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700 text-amber-600 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/60 rounded-xl transition-all flex items-center justify-center"
                               >
                                 <ShieldAlert size={18}/>
                               </button>
                               <button
                                 onClick={() => setDuplicateModal(trip)}
                                 title="Duplicar Programação"
                                 aria-label="Duplicar Programação"
                                 className="no-glass min-w-[40px] min-h-[40px] p-2.5 bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 rounded-xl transition-all flex items-center justify-center"
                               >
                                 <Copy size={18}/>
                               </button>
                               <button
                                 onClick={() => { setEditingId(trip.id); setFormData({ ...trip, selectedTimes: [{ time: trip.departure_time, direction: trip.direction || 'IDA' }] }); setIsModalOpen(true); }}
                                 title="Editar Programação"
                                 aria-label="Editar Programação"
                                 className="no-glass min-w-[40px] min-h-[40px] p-2.5 bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700 text-blue-600 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-xl transition-all flex items-center justify-center"
                               >
                                 <Pencil size={18}/>
                               </button>
                               
                               {deletingId === trip.id ? (
                                 <div className="flex gap-1.5 animate-in fade-in slide-in-from-right-2">
                                   <button 
                                     onClick={async () => { 
                                       await onDeleteTrip(trip.id); 
                                       setDeletingId(null);
                                       addToast("Viagem excluída com sucesso!", "success");
                                       window.dispatchEvent(new CustomEvent('vialivre-refresh-data'));
                                     }} 
                                     className="px-3 py-2 bg-red-600 hover:bg-red-500 text-white text-[11px] font-black uppercase rounded-lg shadow-sm active:scale-95 transition-all"
                                   >
                                     Sim
                                   </button>
                                   <button 
                                     onClick={() => setDeletingId(null)} 
                                     className="no-glass px-3 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border border-slate-300 dark:border-zinc-600 text-[11px] font-black uppercase rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all"
                                   >
                                     Não
                                   </button>
                                 </div>
                               ) : (
                                 <button 
                                   onClick={() => setDeletingId(trip.id)} 
                                   className="no-glass min-w-[40px] min-h-[40px] p-2.5 bg-slate-50 dark:bg-zinc-800/90 border border-slate-200 dark:border-zinc-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-xl transition-all flex items-center justify-center"
                                   title="Excluir Programação"
                                   aria-label="Excluir Programação"
                                 >
                                   <Trash2 size={18}/>
                                 </button>
                               )}
                             </>
                           )}
                      </div>
                    </div>

                    {/* Faixa de Status e Veículo */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="relative group/tripstatus inline-block cursor-help">
                        <div className={`status-indicator-badge text-[11px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-lg inline-flex items-center gap-1.5 transition-colors ${statusBadgeClass}`}>
                          <span>{trip.status}</span>
                        </div>

                        <div className="pointer-events-none absolute bottom-full left-0 mb-2 w-56 bg-slate-900 dark:bg-zinc-950 text-white text-[11px] font-medium p-3 rounded-xl border border-yellow-400/80 opacity-0 group-hover/tripstatus:opacity-100 transition-all duration-200 shadow-2xl z-50 leading-relaxed">
                          {trip.status === 'Atrasada' ? 'Atraso Crítico: Mais de 15 minutos do horário agendado sem início de viagem.' :
                           trip.status === 'Agendada' ? 'Agendado: Aguardando despacho e horário oficial de partida.' :
                           trip.status === 'Concluída' || trip.status === 'Finalizada' ? 'Concluída: Viagem encerrada e dados registrados.' :
                           'Em Rota: Viagem ativa em operação no trajeto.'}
                        </div>
                      </div>

                      <div className="no-glass inline-flex items-center gap-1.5 text-xs font-extrabold font-mono tabular-nums text-indigo-700 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/75 border border-indigo-200 dark:border-indigo-700/80 px-3 py-1 rounded-lg">
                        <Bus size={14} className="text-indigo-600 dark:text-indigo-300 shrink-0" />
                        <span>Veículo #{trip.bus_number || '---'}</span>
                      </div>
                    </div>

                    {/* Tripulação (Layout estruturado e legível) */}
                    <div className={`grid grid-cols-1 ${hasConductor ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 border-t border-slate-200/80 dark:border-zinc-800 pt-4 mt-auto transition-colors`}>
                        <div className="min-w-0">
                          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-0.5">
                            <UserIcon size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                            Motorista
                          </span>
                          <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate" title={trip.driver_name || 'Não atribuído'}>
                            {trip.driver_name || 'Não atribuído'}
                          </p>
                        </div>

                        {hasConductor && (
                          <div className="min-w-0">
                            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-0.5">
                              <Users size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
                              Cobrador
                            </span>
                            <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate" title={trip.conductor_name}>
                              {trip.conductor_name}
                            </p>
                          </div>
                        )}

                        <div className="min-w-0">
                          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-0.5">
                            <UserCheck size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            Fiscal
                          </span>
                          <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate" title={trip.fiscal_name || 'Não atribuído'}>
                            {trip.fiscal_name || 'Não atribuído'}
                          </p>
                        </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {smsModal && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[150] flex items-center justify-center p-4 backdrop-blur-md">
              <div className="bg-white dark:bg-zinc-900 w-full max-w-md rounded-[3rem] p-8 border-4 border-amber-400 shadow-2xl max-h-[90vh] overflow-y-auto custom-scrollbar">
                  <div className="w-16 h-16 bg-amber-400 rounded-3xl mx-auto mb-6 flex items-center justify-center shadow-lg border-2 border-slate-900">
                      <ShieldAlert size={32} className="text-slate-900" />
                  </div>
                  <h3 className="text-xl font-black uppercase italic dark:text-white mb-2 text-center">Enviar Alerta SMS</h3>
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-6 text-center">Notificar motorista {smsModal.driver_name}</p>
                  
                  <textarea 
                    className="w-full p-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl border-none text-xs font-bold dark:text-white outline-none focus:ring-2 ring-amber-400 mb-6 resize-none"
                    rows={4}
                    value={smsMessage || ''}
                    onChange={e => setSmsMessage(e.target.value)}
                  />

                  <div className="flex flex-col gap-3">
                      <button 
                        onClick={() => {
                          if (smsModal.driver_id) {
                            onSendSMS(smsModal.driver_id, smsMessage);
                          }
                          setSmsModal(null);
                        }} 
                        className="w-full py-4 bg-slate-900 dark:bg-zinc-800 hover:bg-slate-800 dark:hover:bg-zinc-700 text-white border border-slate-700 dark:border-zinc-600 rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all"
                      >
                        Enviar Agora
                      </button>
                      <button onClick={() => setSmsModal(null)} className="w-full py-2 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white font-black uppercase text-[11px]">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {duplicateModal && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[150] flex items-center justify-center p-4 backdrop-blur-md">
              <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-[3rem] p-8 border-4 border-yellow-400 shadow-2xl text-center max-h-[90vh] overflow-y-auto custom-scrollbar">
                  <div className="w-16 h-16 bg-yellow-400 rounded-3xl mx-auto mb-6 flex items-center justify-center shadow-lg border-2 border-slate-900">
                      <Copy size={32} className="text-slate-900" />
                  </div>
                  <h3 className="text-xl font-black uppercase italic dark:text-white mb-2">Duplicar Escala</h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-300 uppercase tracking-widest mb-8">Deseja manter os mesmos dados ou realizar alterações?</p>
                  <div className="flex flex-col gap-3">
                      <button onClick={() => handleDuplicateConfirm(duplicateModal, 'auto')} className="w-full py-4 bg-slate-900 dark:bg-zinc-800 hover:bg-slate-800 dark:hover:bg-zinc-700 text-white border border-slate-700 dark:border-zinc-600 rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all">Manter Todos os Dados</button>
                      <button onClick={() => handleDuplicateConfirm(duplicateModal, 'manual')} className="w-full py-4 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl border-2 border-slate-900 active:scale-95 transition-all">Alterar Dados Manuais</button>
                      <button onClick={() => handleDuplicateConfirm(duplicateModal, 'week')} className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2"><Calendar size={16}/> Replicar para Próximos 7 Dias</button>
                      <button onClick={() => setDuplicateModal(null)} className="w-full py-2 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white font-black uppercase text-[11px]">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {turnstileModal && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[200] flex items-center justify-center p-4 backdrop-blur-md">
              <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-[3rem] p-8 border-4 border-indigo-400 shadow-2xl text-center">
                  <div className="w-16 h-16 bg-indigo-400 rounded-3xl mx-auto mb-6 flex items-center justify-center shadow-lg border-2 border-slate-900 text-slate-900">
                      <Hash size={32} />
                  </div>
                  <h3 className="text-xl font-black uppercase italic dark:text-white mb-2">Controle de Catraca</h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-300 uppercase tracking-widest mb-8">
                    {turnstileModal.mode === 'start' ? 'Informe a contagem inicial da catraca' : 'Informe a contagem final da catraca'}
                  </p>
                  
                  <input 
                    type="number" 
                    className="w-full px-6 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl border-2 border-slate-200 dark:border-zinc-700 font-black text-center text-2xl mb-6 text-slate-900 dark:text-white"
                    placeholder="000000"
                    value={turnstileValue}
                    onChange={e => setTurnstileValue(e.target.value === '' ? '' : Number(e.target.value))}
                  />

                  <div className="flex flex-col gap-3">
                      <button 
                        onClick={handleTurnstileConfirm} 
                        disabled={turnstileValue === ''}
                        className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all disabled:opacity-50"
                      >
                        {turnstileModal.mode === 'start' ? 'Confirmar Início' : 'Confirmar Encerramento'}
                      </button>
                      <button onClick={() => setTurnstileModal(null)} className="w-full py-2 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white font-black uppercase text-[11px]">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {closureModal && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[250] flex items-center justify-center p-4 backdrop-blur-md">
              <div className="bg-white dark:bg-zinc-900 w-full max-w-md rounded-[3rem] p-10 border-4 border-emerald-400 shadow-2xl text-center">
                  <div className="w-20 h-20 bg-emerald-400 rounded-3xl mx-auto mb-8 flex items-center justify-center shadow-lg border-2 border-slate-900 text-slate-900">
                      <DollarSign size={40} />
                  </div>
                  <h3 className="text-2xl font-black uppercase italic dark:text-white mb-2">Fechamento de Viagem</h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-300 uppercase tracking-widest mb-10">Resumo operacional da jornada</p>
                  
                  <div className="grid grid-cols-2 gap-4 mb-10">
                      <div className="bg-slate-50 dark:bg-zinc-800 p-6 rounded-3xl border-2 border-slate-200 dark:border-zinc-700">
                          <p className="text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-2">Passageiros</p>
                          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">{closureModal.paxCount}</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-zinc-800 p-6 rounded-3xl border-2 border-slate-200 dark:border-zinc-700">
                          <p className="text-[10px] font-black text-slate-500 dark:text-zinc-400 uppercase mb-2">Receita Est.</p>
                          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">R$ {formatFixed(closureModal.revenue)}</p>
                      </div>
                      <div className="col-span-full bg-slate-900 dark:bg-zinc-950 p-6 rounded-3xl text-emerald-400 border-2 border-slate-800 dark:border-emerald-700/60">
                          <p className="text-[10px] font-black uppercase mb-2 text-emerald-300/80">Diferença de Catraca</p>
                          <p className="text-sm font-black tabular-nums">{closureModal.trip.initial_turnstile} <ArrowRight size={14} className="inline mx-2"/> {closureModal.trip.final_turnstile}</p>
                      </div>
                  </div>

                  <div className="flex flex-col gap-3">
                      <button 
                        onClick={() => setClosureModal(null)} 
                        className="w-full py-5 bg-slate-900 dark:bg-zinc-800 hover:bg-slate-800 dark:hover:bg-zinc-700 text-white border border-slate-700 dark:border-zinc-600 rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl active:scale-95 transition-all"
                      >
                        Confirmar e Sincronizar
                      </button>
                      <button onClick={() => window.print()} className="w-full py-2 text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white font-black uppercase text-[11px] flex items-center justify-center gap-2">
                          <Printer size={16}/> Imprimir Comprovante
                      </button>
                  </div>
              </div>
          </div>
      )}

      {isModalOpen && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[120] flex items-center justify-center p-2 sm:p-4 lg:p-6 backdrop-blur-md transition-colors">
              <div className="bg-white dark:bg-zinc-950 w-full max-w-5xl rounded-[3rem] shadow-2xl flex flex-col max-h-[92vh] border dark:border-zinc-800 overflow-hidden transition-colors">
                  <div className="p-8 border-b dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center transition-colors">
                      <h3 className="text-xl font-black text-slate-900 dark:text-zinc-100 uppercase italic transition-colors">Configurar Escala</h3>
                      <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:rotate-90 transition-transform"><X size={32}/></button>
                  </div>
                  <div className="p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1 bg-white dark:bg-zinc-950 transition-colors">
                      {formError && (
                          <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border-2 border-red-400 text-red-700 dark:text-red-300 text-xs font-bold">
                              {formError}
                          </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 transition-colors">
                          <div className="col-span-full bg-slate-50 dark:bg-zinc-900 p-6 rounded-3xl border border-slate-100 dark:border-zinc-800 space-y-4">
                              <div>
                                  <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2 transition-colors">Empresa para Consulta *</label>
                                  <SearchableSelect
                                      value={formData.company_id || ''}
                                      onChange={(newCompanyId) => {
                                          setFormData({
                                              ...formData,
                                              company_id: newCompanyId,
                                              route_id: '',
                                              route_search: '',
                                              bus_number: '',
                                              bus_search: '',
                                              fiscal_id: '',
                                              fiscal_search: '',
                                              driver_id: '',
                                              driver_search: '',
                                              conductor_id: '',
                                              conductor_search: '',
                                              departure_time: '',
                                              direction: ''
                                          });
                                      }}
                                      buttonClassName="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-white dark:bg-zinc-950 dark:text-zinc-100 shadow-sm outline-none"
                                      placeholder="Todas as Empresas"
                                      emptyOptionLabel="Todas as Empresas"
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
                              <div className="flex items-center gap-3 px-4 py-2">
                                  <input 
                                      type="checkbox" 
                                      id="modal-ignore-company"
                                      checked={formData.ignore_company_filter || false}
                                      onChange={e => setFormData({...formData, ignore_company_filter: e.target.checked})}
                                      className="w-4 h-4 rounded border-slate-300 text-yellow-400 focus:ring-yellow-400"
                                  />
                                  <label htmlFor="modal-ignore-company" className="text-[10px] font-black uppercase text-slate-500 cursor-pointer">Consultar todos os cadastros (Ignorar Empresa)</label>
                              </div>
                          </div>

                          <div className="col-span-full">
                              <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2 transition-colors">Data da Operação *</label>
                              <input type="date" className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 shadow-inner outline-none ${errors.has('trip_date') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`} value={formData.trip_date || ''} onChange={e => setFormData({...formData, trip_date: e.target.value})} />
                          </div>

                          <div className="col-span-full">
                              <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2 transition-colors">Itinerário (Linha) *</label>
                              <div ref={routeRef} className="relative">
                                  <input 
                                      type="text"
                                      className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 transition-colors shadow-inner uppercase outline-none ${errors.has('route_id') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`}
                                      placeholder="Busque por linha ou destino..."
                                      value={routes.find(r => r.id === formData.route_id)?.prefixo_linha ? `${routes.find(r => r.id === formData.route_id)?.prefixo_linha} - ${routes.find(r => r.id === formData.route_id)?.origin} x ${routes.find(r => r.id === formData.route_id)?.destination}` : (formData.route_search || '') || ''}
                                      onFocus={() => {
                                          setActiveDropdown('route');
                                          if (!formData.route_search && !formData.route_id) {
                                              setFormData({...formData, route_search: ' '});
                                          }
                                      }}
                                      onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData({...formData, route_search: val, route_id: ''});
                                          setActiveDropdown('route');
                                      }}
                                  />
                                  {activeDropdown === 'route' && modalRoutes && formData.route_search && !formData.route_id && (
                                      <div role="listbox" className="no-glass absolute z-[200] w-full mt-2 bg-white dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl max-h-48 overflow-y-auto custom-scrollbar">
                                          {modalRoutes.filter(r =>
                                              matchesNormalizedSearch(
                                                formData.route_search,
                                                r.prefixo_linha,
                                                r.code,
                                                r.origin,
                                                r.destination,
                                                r.via1,
                                                r.via2,
                                                r.via3,
                                                ...(r.stops || []),
                                                r.empresa_autuante
                                              )
                                          ).map(r => {
                                              const isAllCompanies = !formData.company_id || formData.company_id === '' || Boolean(formData.ignore_company_filter);
                                              const associatedVehicle = !isAllCompanies 
                                                  ? (modalVehicles.find(v => (v.route_id === r.id || (v as any).default_route_id === r.id) && v.status === 'ATIVO') ||
                                                     modalVehicles.find(v => (v.route_id === r.id || (v as any).default_route_id === r.id) && v.status !== 'INATIVO') ||
                                                     modalVehicles.find(v => v.route_id === r.id || (v as any).default_route_id === r.id))
                                                  : null;

                                              return (
                                                  <button 
                                                      key={r.id} 
                                                      onClick={() => { 
                                                          const autoBus = associatedVehicle && getVehicleInspectionStatus(associatedVehicle, formData.trip_date).allowed
                                                            ? associatedVehicle.prefix
                                                            : (formData.bus_number || '');
                                                          const vehCobradorId = associatedVehicle?.conductor_id || (associatedVehicle as any)?.default_conductor_id;
                                                          const vehCobrador = vehCobradorId ? (drivers.find(d => d.id === vehCobradorId) || availableConductors.find(d => d.id === vehCobradorId)) : null;
                                                          setFormData({
                                                              ...formData, 
                                                              route_id: r.id, 
                                                              route_search: '',
                                                              bus_number: autoBus,
                                                              bus_search: '',
                                                              conductor_id: formData.conductor_id || vehCobradorId || '',
                                                              conductor_name: formData.conductor_name || vehCobrador?.full_name || vehCobrador?.name || '',
                                                              conductor_search: ''
                                                          }); 
                                                          setActiveDropdown(null); 
                                                      }} 
                                                      className="w-full px-6 py-4 text-left hover:bg-yellow-50 dark:hover:bg-zinc-800 border-b border-slate-100 dark:border-zinc-800 last:border-0 transition-colors flex items-center justify-between gap-2"
                                                  >
                                                      <p className="text-xs font-black text-slate-900 dark:text-white uppercase">{r.prefixo_linha} - {r.origin} x {r.destination}</p>
                                                      {associatedVehicle && (
                                                          <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-700 shrink-0">
                                                              Ônibus #{associatedVehicle.prefix}
                                                          </span>
                                                      )}
                                                  </button>
                                              );
                                          })}
                                      </div>
                                  )}
                              </div>

                              <div className="grid grid-cols-3 gap-2 mt-4">
                                  <button 
                                      type="button" 
                                      onClick={() => setFormData({...formData, direction: ''})}
                                      className={`py-3 rounded-2xl font-black text-[10px] uppercase border-2 transition-all ${!formData.direction ? 'bg-slate-900 dark:bg-zinc-700 border-slate-950 dark:border-yellow-400 text-white shadow-lg' : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-200 hover:border-slate-300 dark:hover:border-zinc-500'}`}
                                  >
                                      TODOS
                                  </button>
                                  <button 
                                      type="button" 
                                      onClick={() => setFormData({...formData, direction: 'IDA'})}
                                      className={`py-3 rounded-2xl font-black text-[10px] uppercase border-2 transition-all ${formData.direction === 'IDA' ? 'bg-emerald-600 border-emerald-700 text-white shadow-lg' : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-200 hover:border-slate-300 dark:hover:border-zinc-500'}`}
                                  >
                                      IDA ({selectedRoute?.origin ? `Saída: ${selectedRoute.origin}` : 'Saída Origem'})
                                  </button>
                                  <button 
                                      type="button" 
                                      onClick={() => setFormData({...formData, direction: 'VOLTA'})}
                                      className={`py-3 rounded-2xl font-black text-[10px] uppercase border-2 transition-all ${formData.direction === 'VOLTA' ? 'bg-blue-600 border-blue-700 text-white shadow-lg' : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-200 hover:border-slate-300 dark:hover:border-zinc-500'}`}
                                  >
                                      VOLTA ({selectedRoute?.destination ? `Saída: ${selectedRoute.destination}` : 'Saída Destino'})
                                  </button>
                              </div>
                          </div>
                          
                          <div className="col-span-full transition-colors">
                              <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-300 uppercase mb-2 ml-2 transition-colors">Horário da Partida (Selecione um ou mais) *</label>
                              <div className="flex flex-wrap gap-2 mb-4">
                                  {availableScheduledTimes.map(item => {
                                      const isSelected = (formData.selectedTimes || []).some((t: any) => t.time === item.time && t.direction === item.direction);
                                      
                                      return (
                                          <button 
                                              key={`${item.time}-${item.direction}`} 
                                              type="button" 
                                              onClick={() => handleToggleTime(item.time, item.direction)} 
                                              className={`px-4 py-2 rounded-xl font-mono tabular-nums font-black text-xs border-2 transition-all relative flex flex-col items-center ${
                                                  isSelected ? 'bg-yellow-400 border-slate-900 dark:border-yellow-300 text-slate-950 shadow-md scale-105' : 'bg-slate-50 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-zinc-100 hover:bg-yellow-50 dark:hover:bg-zinc-700'
                                              }`}
                                          >
                                              <span>{item.time}</span>
                                              <span className={`text-[8px] font-black uppercase ${isSelected ? 'text-slate-900/70' : (item.direction === 'IDA' ? 'text-emerald-600 dark:text-emerald-400' : 'text-sky-600 dark:text-sky-400')}`}>{item.direction}</span>
                                          </button>
                                      );
                                  })}
                              </div>
                              <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2 transition-colors">Ou digite um horário manual</label>
                              <input 
                                type="text" 
                                className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 shadow-inner outline-none ${errors.has('times') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`} 
                                value={formData.departure_time || ''} 
                                placeholder="00:00"
                                onChange={e => setFormData({...formData, departure_time: e.target.value})}
                              />
                          </div>

                          <div className="transition-colors">
                              <div className="flex items-center justify-between mb-2 ml-2">
                                  <label className="block text-[10px] font-black text-slate-400 uppercase transition-colors">Veículo *</label>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                      {formData.bus_number && (() => {
                                          const currentBus = vehicles.find(v => v.prefix === formData.bus_number);
                                          const busCobradorId = currentBus?.conductor_id || (currentBus as any)?.default_conductor_id;
                                          const busCobrador = busCobradorId ? (drivers.find(d => d.id === busCobradorId) || availableConductors.find(d => d.id === busCobradorId)) : null;
                                          return busCobrador ? (
                                              <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-800 flex items-center gap-1">
                                                  <CheckCircle2 size={10} /> Cobrador no Veículo: {busCobrador.full_name || busCobrador.name}
                                              </span>
                                          ) : (
                                              <span className="text-[9px] font-bold text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700 flex items-center gap-1">
                                                  Veículo sem cobrador fixo
                                              </span>
                                          );
                                      })()}
                                      {formData.bus_number && formData.route_id && (() => {
                                          const currentBus = vehicles.find(v => v.prefix === formData.bus_number);
                                          const isLinked = currentBus && (currentBus.route_id === formData.route_id || (currentBus as any).default_route_id === formData.route_id);
                                          return isLinked ? (
                                              <span className="text-[9px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                                                  <CheckCircle2 size={10} /> Vinculado ao itinerário
                                              </span>
                                          ) : null;
                                      })()}
                                  </div>
                              </div>
                              <div ref={busRef} className="relative">
                                  <input 
                                      type="text"
                                      className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 transition-colors shadow-inner uppercase outline-none ${errors.has('bus_number') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`}
                                      placeholder="Busque por prefixo ou placa..."
                                      value={vehicles.find(v => v.prefix === formData.bus_number)?.prefix ? `#${vehicles.find(v => v.prefix === formData.bus_number)?.prefix} - ${vehicles.find(v => v.prefix === formData.bus_number)?.plate}` : (formData.bus_search || '')}
                                      onFocus={() => {
                                          setActiveDropdown('bus');
                                          setFormData({...formData, bus_search: formData.bus_search || ' ', bus_number: ''});
                                      }}
                                      onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData({...formData, bus_search: val, bus_number: ''});
                                          setActiveDropdown('bus');
                                      }}
                                  />
                                  {activeDropdown === 'bus' && modalVehicles && formData.bus_search && !formData.bus_number && (
                                      <div role="listbox" className="no-glass absolute z-[200] w-full mt-2 bg-white dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl max-h-48 overflow-y-auto custom-scrollbar">
                                          {[...modalVehicles].sort((a, b) => {
                                              const aLinked = formData.route_id && (a.route_id === formData.route_id || (a as any).default_route_id === formData.route_id) ? 1 : 0;
                                              const bLinked = formData.route_id && (b.route_id === formData.route_id || (b as any).default_route_id === formData.route_id) ? 1 : 0;
                                              return bLinked - aLinked;
                                          }).filter(v =>
                                              matchesNormalizedSearch(
                                                formData.bus_search,
                                                v.prefix,
                                                v.plate,
                                                v.chassis,
                                                v.model,
                                                v.company_name
                                              )
                                          ).map(v => {
                                              const inspCheck = getVehicleInspectionStatus(v, formData.trip_date);
                                              return (
                                                  <button
                                                      key={v.id}
                                                      type="button"
                                                      onClick={() => {
                                                          if (!inspCheck.allowed) {
                                                              addToast(`BLOQUEIO DE SEGURANÇA: Veículo #${v.prefix} indisponível — ${inspCheck.reason}.`, 'error');
                                                              return;
                                                          }
                                                          const vehCobradorId = v.conductor_id || (v as any).default_conductor_id;
                                                          const vehCobrador = vehCobradorId ? (drivers.find(d => d.id === vehCobradorId) || availableConductors.find(d => d.id === vehCobradorId)) : null;
                                                          setErrors(prev => { const next = new Set(prev); next.delete('bus_number'); return next; });
                                                          setFormError(null);
                                                          setFormData({
                                                              ...formData, 
                                                              bus_number: v.prefix, 
                                                              bus_search: '',
                                                              conductor_id: formData.conductor_id || vehCobradorId || '',
                                                              conductor_name: formData.conductor_name || vehCobrador?.full_name || vehCobrador?.name || '',
                                                              conductor_search: ''
                                                          }); 
                                                          setActiveDropdown(null); 
                                                      }}
                                                      className={`w-full px-6 py-4 text-left border-b border-slate-100 dark:border-zinc-800 last:border-0 transition-colors flex items-center justify-between gap-3 ${
                                                          inspCheck.allowed
                                                            ? 'hover:bg-yellow-50 dark:hover:bg-zinc-800 cursor-pointer'
                                                            : 'bg-red-50/60 dark:bg-red-950/20 opacity-75 cursor-not-allowed'
                                                      }`}
                                                  >
                                                      <div className="min-w-0">
                                                          <p className={`text-xs font-black uppercase ${inspCheck.allowed ? 'text-slate-900 dark:text-white' : 'text-red-700 dark:text-red-300'}`}>
                                                              #{v.prefix} - {v.plate}
                                                          </p>
                                                          <p className={`text-[10px] font-bold mt-0.5 ${inspCheck.allowed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                                              {inspCheck.reason}{inspCheck.dateLabel && inspCheck.allowed ? ` (${inspCheck.dateLabel})` : ''}
                                                          </p>
                                                      </div>
                                                      <div className="flex items-center gap-1.5 shrink-0">
                                                          <span className={`text-[8px] font-black uppercase px-2 py-0.5 rounded-md border ${
                                                              inspCheck.allowed
                                                                ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-700'
                                                                : 'text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-950/60 border-red-300 dark:border-red-700'
                                                          }`}>
                                                              {inspCheck.allowed ? inspCheck.statusLabel : `BLOQUEADO: ${inspCheck.statusLabel}`}
                                                          </span>
                                                          {formData.route_id && (v.route_id === formData.route_id || (v as any).default_route_id === formData.route_id) && (
                                                              <span className="text-[8px] font-bold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-700">
                                                                  Rota Vinculada
                                                              </span>
                                                          )}
                                                      </div>
                                                  </button>
                                              );
                                          })}
                                      </div>
                                  )}
                              </div>
                          </div>

                          <div className="transition-colors">
                              <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-300 uppercase mb-2 ml-2 transition-colors">Fiscal Responsável *</label>
                              <div ref={fiscalRef} className="relative">
                                  <input 
                                      type="text"
                                      className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 transition-colors shadow-inner uppercase outline-none ${errors.has('fiscal_id') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`}
                                      placeholder="Busque por nome..."
                                      value={availableFiscals.find(f => f.id === formData.fiscal_id)?.full_name ? availableFiscals.find(f => f.id === formData.fiscal_id)?.full_name : (formData.fiscal_search || '')}
                                      onFocus={() => {
                                          setActiveDropdown('fiscal');
                                          setFormData({...formData, fiscal_search: formData.fiscal_search || ' ', fiscal_id: ''});
                                      }}
                                      onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData({...formData, fiscal_search: val, fiscal_id: ''});
                                          setActiveDropdown('fiscal');
                                      }}
                                  />
                                  {activeDropdown === 'fiscal' && modalFiscals && formData.fiscal_search && !formData.fiscal_id && (
                                      <div role="listbox" className="no-glass absolute z-[200] w-full mt-2 bg-white dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl max-h-48 overflow-y-auto custom-scrollbar">
                                          {modalFiscals.filter(f =>
                                              matchesNormalizedSearch(
                                                formData.fiscal_search,
                                                f.full_name,
                                                f.name,
                                                f.cpf,
                                                f.registration_id,
                                                f.phone,
                                                f.email
                                              )
                                          ).map(f => (
                                              <button key={f.id} onClick={() => { setFormData({...formData, fiscal_id: f.id, fiscal_search: ''}); setActiveDropdown(null); }} className="w-full px-6 py-4 text-left hover:bg-yellow-50 dark:hover:bg-zinc-800 border-b border-slate-100 dark:border-zinc-800 last:border-0 transition-colors">
                                                  <p className="text-xs font-black text-slate-900 dark:text-white uppercase">{f.full_name || f.name}</p>
                                              </button>
                                          ))}
                                      </div>
                                  )}
                              </div>
                          </div>

                          <div className="col-span-full transition-colors">
                              <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-300 uppercase mb-2 ml-2 transition-colors">Motorista *</label>
                              <div ref={driverRef} className="relative">
                                  <input 
                                      type="text"
                                      className={`w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 transition-colors shadow-inner uppercase outline-none ${errors.has('driver_id') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-100 dark:border-zinc-800'}`}
                                      placeholder="Busque por nome..."
                                      value={availableDrivers.find(d => d.id === formData.driver_id)?.full_name ? availableDrivers.find(d => d.id === formData.driver_id)?.full_name : (formData.driver_search || '')}
                                      onFocus={() => {
                                          setActiveDropdown('driver');
                                          setFormData({...formData, driver_search: formData.driver_search || ' ', driver_id: ''});
                                      }}
                                      onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData({...formData, driver_search: val, driver_id: ''});
                                          setActiveDropdown('driver');
                                      }}
                                  />
                                  {activeDropdown === 'driver' && modalDrivers && formData.driver_search && !formData.driver_id && (
                                      <div role="listbox" className="no-glass absolute z-[200] w-full mt-2 bg-white dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl max-h-48 overflow-y-auto custom-scrollbar">
                                          {modalDrivers.filter(d =>
                                              matchesNormalizedSearch(
                                                formData.driver_search,
                                                d.full_name,
                                                d.name,
                                                d.cpf,
                                                d.registration_id,
                                                d.phone,
                                                d.email,
                                                d.license_type
                                              )
                                          ).map(d => {
                                              const points = userFines
                                                  .filter(f => f.user_id === d.id && f.status !== 'RECURSO')
                                                  .reduce((acc, f) => acc + (f.points || 0), 0);
                                              const isBlocked = d.cnh_limit && points >= d.cnh_limit;

                                              return (
                                                  <button 
                                                      key={d.id} 
                                                      onClick={() => {
                                                          if (isBlocked) {
                                                              addToast("MOTORISTA BLOQUEADO: Alerta de segurança CNH.", "warning");
                                                          }
                                                          setFormData({...formData, driver_id: d.id, driver_search: ''});
                                                          setActiveDropdown(null);
                                                      }} 
                                                      className={`w-full px-6 py-4 text-left border-b border-slate-100 dark:border-zinc-800 last:border-0 transition-colors flex items-center justify-between ${isBlocked ? 'bg-red-50 hover:bg-red-100 dark:bg-red-950/60 dark:hover:bg-red-900/70' : 'hover:bg-yellow-50 dark:hover:bg-zinc-800'}`}
                                                  >
                                                      <div className="flex items-center gap-3">
                                                          {isBlocked && <Ban size={14} className="text-red-500 dark:text-red-300" />}
                                                          <p className={`text-xs font-black uppercase ${isBlocked ? 'text-red-600 dark:text-red-200' : 'text-slate-900 dark:text-white'}`}>{d.full_name || d.name}</p>
                                                      </div>
                                                      {isBlocked ? (
                                                          <span className="text-[8px] font-black bg-red-600 text-white px-2 py-0.5 rounded uppercase tracking-tighter shadow-sm animate-pulse">Bloqueado ({points} pts)</span>
                                                      ) : points > 0 ? (
                                                          <span className="text-[8px] font-black text-slate-500 dark:text-zinc-300 uppercase tracking-tighter">{points} PTS</span>
                                                      ) : null}
                                                  </button>
                                              );
                                          })}
                                      </div>
                                  )}
                              </div>
                          </div>

                          <div className="col-span-full transition-colors">
                              <label className="block text-[10px] font-black text-slate-500 dark:text-zinc-300 uppercase mb-2 ml-2 transition-colors">Cobrador (Opcional)</label>
                              <div ref={conductorRef} className="relative">
                                  <input 
                                      type="text"
                                      className="w-full px-5 py-4 border-2 border-slate-100 dark:border-zinc-800 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100 transition-colors shadow-inner uppercase"
                                      placeholder="Busque por nome..."
                                      value={availableConductors.find(c => c.id === formData.conductor_id)?.full_name ? availableConductors.find(c => c.id === formData.conductor_id)?.full_name : (formData.conductor_search || '')}
                                      onFocus={() => {
                                          setActiveDropdown('conductor');
                                          setFormData({...formData, conductor_search: formData.conductor_search || ' ', conductor_id: ''});
                                      }}
                                      onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData({...formData, conductor_search: val, conductor_id: ''});
                                          setActiveDropdown('conductor');
                                      }}
                                  />
                                  {activeDropdown === 'conductor' && modalConductors && formData.conductor_search && !formData.conductor_id && (
                                      <div role="listbox" className="no-glass absolute z-[200] w-full mt-2 bg-white dark:bg-zinc-900 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl shadow-2xl max-h-48 overflow-y-auto custom-scrollbar">
                                          {modalConductors.filter(c =>
                                              matchesNormalizedSearch(
                                                formData.conductor_search,
                                                c.full_name,
                                                c.name,
                                                c.cpf,
                                                c.registration_id,
                                                c.phone,
                                                c.email
                                              )
                                          ).map(c => (
                                              <button key={c.id} onClick={() => { setFormData({...formData, conductor_id: c.id, conductor_search: ''}); setActiveDropdown(null); }} className="w-full px-6 py-4 text-left hover:bg-yellow-50 dark:hover:bg-zinc-800 border-b border-slate-100 dark:border-zinc-800 last:border-0 transition-colors">
                                                  <p className="text-xs font-black text-slate-900 dark:text-white uppercase">{c.full_name || c.name}</p>
                                              </button>
                                          ))}
                                      </div>
                                  )}
                              </div>
                              <div className="mt-2 ml-2 flex items-center gap-1.5 text-[9px] font-bold">
                                  {!formData.conductor_id ? (
                                      <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 rounded-xl border border-amber-200 dark:border-amber-800/50">
                                          <Info size={13} className="shrink-0" /> Campo Cobrador não preenchido: O Motorista Urbano escalado terá acesso automático à aba Cobrador na Central de Operações.
                                      </span>
                                  ) : (
                                      <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/50">
                                          <CheckCircle2 size={13} className="shrink-0" /> Cobrador designado para a viagem.
                                      </span>
                                  )}
                              </div>
                          </div>
                      </div>
                      <button 
                        onClick={handleSave} 
                        disabled={isSaving}
                        className="w-full py-5 bg-yellow-400 text-slate-900 rounded-[2rem] font-black uppercase text-xs shadow-xl active:scale-95 flex items-center justify-center gap-2 border-2 border-slate-900 transition-all disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="animate-spin" size={20} /> : <Save size={20}/>} 
                        {isSaving ? 'Salvando na Nuvem...' : 'Gravar Programação'}
                      </button>
                  </div>
              </div>
          </div>
      )}
    </div>
  );
};

export default TripSchedule;