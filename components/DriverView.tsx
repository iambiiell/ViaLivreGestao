
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { BusRoute, Trip, User, Vehicle, Company, TicketSale, TripStatus } from '../types';
import { motion, AnimatePresence } from 'framer-motion';
import { db } from '../services/database';
import { toNum, formatFixed } from '../utils/number';
import { SearchableSelect } from './SearchableSelect';
import { 
  BusFront, 
  Clock, 
  MapPin, 
  CheckCircle2, 
  Play, 
  Square, 
  AlertCircle, 
  ArrowRight, 
  Calendar,
  Hash,
  Search,
  ClipboardList,
  User as UserIcon,
  Ticket,
  X,
  Navigation,
  Gauge,
  Droplets,
  CheckSquare,
  DollarSign,
  CreditCard,
  History,
  AlertTriangle,
  Layout,
  Wallet,
  Coins,
  QrCode,
  Layers,
  ChevronDown,
  Eye
} from 'lucide-react';
import TripSelectionModal from './TripSelectionModal';

interface DriverViewProps {
  trips: Trip[];
  routes: BusRoute[];
  vehicles: Vehicle[];
  companies: Company[];
  currentUser: User | null;
  onUpdateTrip: (trip: Trip) => void;
  addToast: (message: string, type?: 'success' | 'white' | 'error' | 'warning' | 'info') => void;
  forcedRole?: 'URBANO' | 'RODOVIARIO' | 'COBRADOR';
  isSupervision?: boolean;
  ticketingConfig?: any;
}

const DriverView: React.FC<DriverViewProps> = ({ 
  trips = [], 
  routes = [], 
  vehicles = [], 
  companies = [],
  currentUser, 
  onUpdateTrip, 
  addToast,
  forcedRole,
  isSupervision = false,
  ticketingConfig
}) => {
  const [filterDate, setFilterDate] = useState(new Date().toISOString().split('T')[0]);
  const [showTutorial, setShowTutorial] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [checkinModal, setCheckinModal] = useState<{ trip: Trip; mode: 'start' | 'end' } | null>(null);

  useEffect(() => {
    if (currentUser?.id) {
      const isCompleted = localStorage.getItem(`vialivre_driver_tutorial_completed_${currentUser.id}`);
      if (!isCompleted) {
        setShowTutorial(true);
      }
    }
  }, [currentUser]);
  const [boardingMapTrip, setBoardingMapTrip] = useState<Trip | null>(null);
  const [showVTPrompt, setShowVTPrompt] = useState(false);
  const [vtInputTemp, setVtInputTemp] = useState('');
  const [tickets, setTickets] = useState<TicketSale[]>([]);
  const [ticketQuantity, setTicketQuantity] = useState<number>(1);
  const [formData, setFormData] = useState<any>({
    odometer: '',
    fuel: 'CHEIO',
    checklist: false,
    turnstile: '',
    ticketNumber: '',
    cash: '',
    cardPix: '',
    gratuity: '',
    confirm: false
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    audioRef.current = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
            setCheckinModal(null);
            setBoardingMapTrip(null);
        }
        if (e.key === 'Enter') {
            const activeElement = document.activeElement;
            if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'SELECT' || activeElement.tagName === 'TEXTAREA')) {
                const form = activeElement.closest('form');
                if (form) {
                    const inputs = Array.from(form.querySelectorAll('input, select, textarea')) as HTMLElement[];
                    const index = inputs.indexOf(activeElement as HTMLElement);
                    if (index > -1 && index < inputs.length - 1) {
                        inputs[index + 1].focus();
                        e.preventDefault();
                    }
                }
            }
        }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [checkinModal, boardingMapTrip]);

  const jobRole = useMemo(() => {
    if (forcedRole) return forcedRole;
    const role = currentUser?.role?.toUpperCase() || '';
    if (role.includes('RODOVIARIO')) return 'RODOVIARIO';
    if (role.includes('COBRADOR')) return 'COBRADOR';
    if (role.includes('URBANO')) return 'URBANO';
    
    const title = currentUser?.job_title?.toUpperCase() || '';
    if (title.includes('RODOVIÁRIO') || title.includes('RODOVIARIO')) return 'RODOVIARIO';
    if (title.includes('COBRADOR')) return 'COBRADOR';
    return 'URBANO';
  }, [currentUser, forcedRole]);

  // Real-time tickets
  useEffect(() => {
    const fetchTickets = async () => {
      try {
        const allSales = await db.fetchAll<TicketSale>('ticket_sales');
        setTickets(allSales || []);
      } catch (err) {
        console.warn('Erro ao buscar vendas no DriverView:', err);
      }
    };
    fetchTickets();

    const sub = db.subscribeTable('ticket_sales', (payload) => {
      if (payload.eventType === 'INSERT' && payload.new) {
        const newTicket = payload.new as TicketSale;
        setTickets(prev => [...prev.filter(t => t.id !== newTicket.id), newTicket]);
        
        // Notify if it's for an active trip
        const activeTripIds = myTrips.filter(t => t.status === 'Em Andamento' || t.status === 'Em Rota').map(t => t.id);
        if (activeTripIds.includes(newTicket.trip_id)) {
            addToast(`Passagem Registrada: ${newTicket.payment_method || 'Venda'} - R$ ${formatFixed(newTicket.total_price)}`, 'success');
            if (audioRef.current) {
                audioRef.current.currentTime = 0;
                audioRef.current.play().catch(err => console.error("Erro ao tocar alarme:", err));
            }
        }
      } else if (payload.eventType === 'UPDATE' && payload.new) {
        setTickets(prev => prev.map(t => t.id === payload.new.id ? payload.new : t));
      } else if (payload.eventType === 'DELETE' && payload.old) {
        setTickets(prev => prev.filter(t => t.id !== payload.old.id));
      }
    });

    return () => { sub.unsubscribe(); };
  }, [jobRole, filterDate, currentUser]);

  const myTrips = useMemo(() => {
    const isUserAdmin = currentUser?.role === 'ADMIN' || (currentUser?.job_title || '').toUpperCase().includes('ADMINISTRADOR') || currentUser?.is_full_admin;
    const isUserFiscal = (currentUser?.role || '').toUpperCase() === 'FISCAL' || (currentUser?.job_title || '').toUpperCase().includes('FISCAL');
    const isUserDespachante = (currentUser?.role || '').toUpperCase() === 'DESPACHANTE' || (currentUser?.job_title || '').toUpperCase().includes('DESPACHANTE');

    return trips.filter(t => {
        if (!isUserAdmin && !isUserFiscal && !isUserDespachante) {
            // Collaborators (Drivers, Conductors) see trips assigned to themselves by ID or by Name
            const isDriver = t.driver_id === currentUser?.id || (currentUser?.full_name && t.driver_name === currentUser.full_name) || (currentUser?.name && t.driver_name === currentUser.name);
            const isConductor = t.conductor_id === currentUser?.id || (currentUser?.full_name && t.conductor_name === currentUser.full_name) || (currentUser?.name && t.conductor_name === currentUser.name);
            const isFiscal = t.fiscal_id === currentUser?.id || (currentUser?.full_name && t.fiscal_name === currentUser.full_name) || (currentUser?.name && t.fiscal_name === currentUser.name);
            
            if (!isDriver && !isConductor && !isFiscal) return false;
        } else {
            // Supervisor mode (Admin, Fiscal, Despachante)
            if (!isSupervision && !isUserFiscal && !isUserDespachante) {
                const isAssigned = (t.driver_id === currentUser?.id || t.conductor_id === currentUser?.id || t.fiscal_id === currentUser?.id);
                if (!isAssigned) return false;
            }
        }
        
        if (t.trip_date !== filterDate) return false;

        // If a specific cargo tab is selected (URBANO, RODOVIARIO, COBRADOR)
        if (forcedRole) {
            if (jobRole === 'URBANO') return t.trip_type === 'Urbano';
            if (jobRole === 'RODOVIARIO') return t.trip_type === 'Rodoviário';
            if (jobRole === 'COBRADOR') return true;
        }
        
        return true;
    }).sort((a, b) => (a.departure_time || '00:00').localeCompare(b.departure_time || '00:00'));
  }, [trips, currentUser, filterDate, routes, jobRole, forcedRole, isSupervision]);

  const activeTrip = useMemo(() => myTrips.find(t => t.status === 'Em Andamento' || t.status === 'Em Rota'), [myTrips]);

  const isFiscalOrAdmin = isSupervision || 
    (currentUser?.role || '').toUpperCase() === 'ADMIN' || 
    currentUser?.is_full_admin || 
    (currentUser?.job_title || '').toUpperCase().includes('ADMINISTRADOR') || 
    (currentUser?.job_title || '').toUpperCase().includes('ADMIN') || 
    (currentUser?.role || '').toUpperCase() === 'FISCAL' || 
    (currentUser?.job_title || '').toUpperCase().includes('FISCAL');

  const isUserFiscal = (currentUser?.role || '').toUpperCase() === 'FISCAL' || (currentUser?.job_title || '').toUpperCase().includes('FISCAL');

  const handleStartTrip = (trip: Trip) => {
    if (isFiscalOrAdmin) {
      addToast("Fiscais e Administradores operam em modo de supervisão e auditoria. Não é permitido iniciar ou finalizar viagens.", "error");
      return;
    }
    if (activeTrip && activeTrip.id !== trip.id) {
        addToast("Você já possui uma viagem em andamento. Finalize-a antes de iniciar outra.", "error");
        return;
    }

    // Sincronização automática com o veículo cadastrado
    const assignedVehicle = vehicles.find(v => v.prefix === trip.bus_number || v.id === (trip as any).vehicle_id);
    const initialOdo = (trip.initial_odometer !== undefined && trip.initial_odometer !== null && trip.initial_odometer !== 0)
      ? trip.initial_odometer
      : (assignedVehicle?.mileage ?? (assignedVehicle as any)?.last_odometer ?? '');
    const initialTurnstile = (trip.initial_turnstile !== undefined && trip.initial_turnstile !== null && trip.initial_turnstile !== 0)
      ? trip.initial_turnstile
      : ((assignedVehicle as any)?.last_turnstile ?? assignedVehicle?.current_turnstile_count ?? '');

    setFormData({
        odometer: initialOdo,
        fuel: trip.fuel_level || 'CHEIO',
        checklist: !!trip.checklist_ok,
        turnstile: initialTurnstile,
        ticketNumber: trip.initial_ticket_number || '',
        confirm: false
    });
    setCheckinModal({ trip, mode: 'start' });
  };

  const handleEndTrip = (trip: Trip) => {
    if (isFiscalOrAdmin) {
      addToast("Fiscais e Administradores operam em modo de supervisão e auditoria. Não é permitido iniciar ou finalizar viagens.", "error");
      return;
    }
    const route = routes.find(r => r.id === trip.route_id);
    const configuredMethods = (route?.payment_methods_accepted && route.payment_methods_accepted.length > 0)
      ? route.payment_methods_accepted
      : (ticketingConfig?.payment_methods || ['DINHEIRO', 'PIX', 'CREDITO', 'DEBITO', 'VALE_TRANSPORTE', 'IMPCARD']);

    const currentBreakdown: { [method: string]: number } = { ...(trip.payment_breakdown || {}) };
    
    // Ensure all standard methods are present
    configuredMethods.forEach((m: string) => {
      const norm = m.toUpperCase().replace(/[ ]/g, '_');
      if (currentBreakdown[norm] === undefined) {
        if (norm === 'DINHEIRO' && trip.cash_total) {
          currentBreakdown[norm] = trip.cash_total;
        } else {
          currentBreakdown[norm] = 0;
        }
      }
    });

    const assignedVehicle = vehicles.find(v => v.prefix === trip.bus_number || v.id === (trip as any).vehicle_id);
    const finalOdo = trip.final_odometer || assignedVehicle?.mileage || '';
    const finalTurnstile = trip.final_turnstile || (assignedVehicle as any)?.last_turnstile || assignedVehicle?.current_turnstile_count || '';

    setFormData({
        odometer: finalOdo,
        fuel: trip.fuel_level || 'CHEIO',
        checklist: !!trip.checklist_ok,
        turnstile: finalTurnstile,
        ticketNumber: trip.final_ticket_number || '',
        cash: trip.cash_total !== undefined ? trip.cash_total : '',
        cardPix: trip.card_pix_total !== undefined ? trip.card_pix_total : '',
        gratuity: trip.gratuity_total !== undefined ? trip.gratuity_total : '',
        breakdown: currentBreakdown,
        confirm: false
    });
    setCheckinModal({ trip, mode: 'end' });
  };

  const handleConfirmClosure = () => {
    if (!checkinModal) return;
    const { trip, mode } = checkinModal;

    if (!formData.confirm) {
        addToast("Marque a checkbox de confirmação para salvar.", "warning");
        return;
    }

    const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const isUrban = trip.trip_type === 'Urbano';
    const assignedVehicle = vehicles.find(v => v.prefix === trip.bus_number || v.id === (trip as any).vehicle_id);

    const updateData: Partial<Trip> = {
        ...trip,
        fuel_level: formData.fuel,
        checklist_ok: formData.checklist,
    };

    if (mode === 'start') {
        // Cálculo de pontualidade no início da viagem para contabilizar adiantamentos e atrasos no Pátio
        const [schH, schM] = (trip.departure_time || '00:00').split(':').map(Number);
        const [actH, actM] = now.split(':').map(Number);
        const diffMinutes = (actH * 60 + actM) - (schH * 60 + schM);

        let tripStatus: TripStatus = 'Em Andamento';
        if (diffMinutes > 3) {
          tripStatus = 'Atrasada';
        }

        updateData.status = tripStatus;
        updateData.actual_start_time = now;
        (updateData as any).started_at = new Date().toISOString();
        (updateData as any).start_delay_minutes = diffMinutes;

        // Automatic Exit Log
        if (jobRole !== 'COBRADOR') {
            db.create('driver_logs', {
                driver_id: currentUser?.id,
                user_id: currentUser?.id,
                created_by: currentUser?.id,
                vehicle_id: assignedVehicle?.id,
                odometer_start: Number(formData.odometer) || 0,
                created_at: new Date().toISOString(),
                status: 'OPEN',
                system_id: currentUser?.system_id || db.getSystemId(),
                notes: `Início de viagem - Viagem ${trip.id} às ${now}`
            }).catch(err => console.error("Erro ao salvar log automático:", err));
        }

        if (jobRole !== 'COBRADOR') updateData.initial_odometer = Number(formData.odometer);
        if (isUrban || jobRole === 'COBRADOR') updateData.initial_turnstile = Number(formData.turnstile);
        if (jobRole === 'RODOVIARIO') updateData.initial_ticket_number = formData.ticketNumber;
    } else {
        updateData.status = 'Concluída';
        updateData.finished = true;
        updateData.actual_end_time = now;
        (updateData as any).finished_at = new Date().toISOString();

        if (jobRole !== 'COBRADOR') updateData.final_odometer = Number(formData.odometer);
        
        // Sincronizar de volta odômetro e roleta atualizados no veículo para as próximas viagens
        if (assignedVehicle) {
          const updatedMileage = Number(formData.odometer) || assignedVehicle.mileage;
          const updatedTurnstile = Number(formData.turnstile) || (assignedVehicle as any).last_turnstile || assignedVehicle.current_turnstile_count;
          db.update('vehicles', {
            id: assignedVehicle.id,
            mileage: updatedMileage,
            last_turnstile: updatedTurnstile,
            current_turnstile_count: updatedTurnstile
          }).catch(err => console.warn('Erro ao sincronizar dados com o veículo:', err));
        }

        if (isUrban || jobRole === 'COBRADOR') {
            updateData.final_turnstile = Number(formData.turnstile);
            
            const breakdown = formData.breakdown || {};
            let cashVal = Number(formData.cash) || 0;
            let cardPixVal = Number(formData.cardPix) || 0;

            if (Object.keys(breakdown).length > 0) {
              cashVal = Number(breakdown['DINHEIRO'] || 0);
              let nonCash = 0;
              Object.entries(breakdown).forEach(([k, v]) => {
                if (k !== 'DINHEIRO' && k !== 'GRATUIDADE' && k !== 'GRATUITO') {
                  nonCash += Number(v) || 0;
                }
              });
              cardPixVal = nonCash;
              updateData.payment_breakdown = breakdown;
            }

            updateData.cash_total = cashVal;
            updateData.card_pix_total = cardPixVal;
            updateData.gratuity_total = Number(formData.gratuity) || 0;
        }
        if (jobRole === 'RODOVIARIO') updateData.final_ticket_number = formData.ticketNumber;
    }

    onUpdateTrip(updateData as Trip);
    addToast(`Viagem ${mode === 'start' ? 'iniciada' : 'finalizada'} com sucesso!`);
    setCheckinModal(null);
  };

  const finalizeSection = async (trip: Trip) => {
    const route = routes.find(r => r.id === trip.route_id);
    if (!route || !route.sections) return;

    const currentIndex = trip.current_section_index || 0;
    const currentSection = route.sections[currentIndex];
    
    if (!currentSection) return;

    // Update tickets status
    const ticketsToUpdate = tickets.filter(t => t.trip_id === trip.id && t.section_destination === currentSection.destination && t.status === 'boarded');
    
    for (const ticket of ticketsToUpdate) {
        await db.update('ticket_sales', { id: ticket.id, status: 'disembarked' } as any);
    }

    const nextIndex = currentIndex + 1;
    onUpdateTrip({
        ...trip,
        current_section_index: nextIndex >= route.sections.length ? currentIndex : nextIndex
    });

    addToast(`Seção ${currentSection.name} finalizada. Poltronas liberadas.`);
  };

  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>('DINHEIRO');
  const [couponCode, setCouponCode] = useState('');
  const [discountValue, setDiscountValue] = useState(0);

  // Auto-fill and apply coupons based on selected payment method
  useEffect(() => {
    if (!ticketingConfig || !ticketingConfig.active_coupons) {
      if (discountValue > 0) {
        setDiscountValue(0);
        setCouponCode('');
      }
      return;
    }

    // Find any coupon specifically linked to this selected payment method, e.g. [PGTO: DINHEIRO]
    const matchedCoupon = (ticketingConfig.active_coupons || []).find((c: any) => {
      if (c.conditions && c.conditions.includes('[PGTO:')) {
        const requiredMethod = c.conditions.match(/\[PGTO:\s*(.+?)\]/)?.[1];
        return requiredMethod && requiredMethod.toUpperCase() === selectedPaymentMethod.toUpperCase();
      }
      return false;
    });

    if (matchedCoupon) {
      setCouponCode(matchedCoupon.code);

      // Apply coupon discount automatically
      const route = routes.find(r => r.id === activeTrip?.route_id);
      const sectionIndex = activeTrip?.current_section_index;
      const basePrice = (sectionIndex === -1 || sectionIndex === undefined) 
          ? toNum(route?.price) 
          : toNum(route?.sections?.[sectionIndex]?.price);

      const discount = matchedCoupon.type === 'PERCENT' ? (basePrice * (toNum(matchedCoupon.discount) / 100)) : toNum(matchedCoupon.discount);
      setDiscountValue(discount);
      addToast(`Cupom ${matchedCoupon.code} aplicado automaticamente para a forma de pagamento ${selectedPaymentMethod}!`, "success");
    } else {
      // If there was an active payment-method-specific coupon but it doesn't apply, reset it
      setDiscountValue(0);
      setCouponCode('');
    }
  }, [selectedPaymentMethod, ticketingConfig, activeTrip, routes]);

  const [paymentDetails, setPaymentDetails] = useState({
      received: '',
      change: 0,
      cardOrCpf: ''
  });

  const handleApplyCoupon = () => {
    if (!couponCode || !ticketingConfig) return;
    const coupon = (ticketingConfig.active_coupons || []).find((c: any) => 
        c.code.toUpperCase() === couponCode.toUpperCase() || 
        (c.numeric_code && c.numeric_code === couponCode)
    );

    if (coupon) {
        // Validation: Payment Method Restriction
        if (coupon.conditions && coupon.conditions.includes('[PGTO:')) {
            const requiredMethod = coupon.conditions.match(/\[PGTO:\s*(.+?)\]/)?.[1];
            if (requiredMethod && selectedPaymentMethod !== requiredMethod.toUpperCase()) {
                setDiscountValue(0);
                addToast(`Este cupom é válido apenas para pagamento via ${requiredMethod.toUpperCase()}.`, "warning");
                return;
            }
        }

        const route = routes.find(r => r.id === activeTrip?.route_id);
        const sectionIndex = activeTrip?.current_section_index;
        const basePrice = (sectionIndex === -1 || sectionIndex === undefined) 
            ? toNum(route?.price) 
            : toNum(route?.sections?.[sectionIndex]?.price);

        const couponDisc = toNum(coupon.discount);
        const discount = coupon.type === 'PERCENT' ? (basePrice * (couponDisc / 100)) : couponDisc;
        setDiscountValue(discount);
        addToast(`Cupom ${coupon.code} aplicado! Desconto de R$ ${formatFixed(discount)}`, "success");
    } else {
        setDiscountValue(0);
        addToast("Cupom inválido ou expirado.", "error");
    }
  };

  // Viagens associadas ao Cobrador para fechar caixa apenas na última viagem do dia
  const conductorTrips = useMemo(() => {
    const currentId = currentUser?.id;
    const currentName = (currentUser?.full_name || currentUser?.name || '').trim().toLowerCase();
    return myTrips.filter(t => {
      const isAssignedConductor = (t.conductor_id && t.conductor_id === currentId) || 
        (t.conductor_name && t.conductor_name.trim().toLowerCase() === currentName);
      const isAssignedDriverWithoutConductor = !t.conductor_id && !t.conductor_name && 
        ((t.driver_id && t.driver_id === currentId) || (t.driver_name && t.driver_name.trim().toLowerCase() === currentName));
      return isAssignedConductor || isAssignedDriverWithoutConductor;
    }).sort((a, b) => (a.departure_time || '00:00').localeCompare(b.departure_time || '00:00'));
  }, [myTrips, currentUser]);

  const isLastTripForConductor = useMemo(() => {
    if (conductorTrips.length <= 1) return true;
    const lastTrip = conductorTrips[conductorTrips.length - 1];
    return activeTrip?.id === lastTrip?.id;
  }, [conductorTrips, activeTrip]);

  const handleRegisterPassage = async () => {
    if (!activeTrip) return;
    const route = routes.find(r => r.id === activeTrip.route_id);
    if (!route) return;

    let basePrice = 0;
    let label = '';

    const sectionIndex = activeTrip.current_section_index;
    
    if (sectionIndex === -1 || sectionIndex === undefined) {
      basePrice = toNum(route.price);
      label = "Passagem INTEGRAL";
    } else {
      const section = route.sections?.[sectionIndex];
      if (section) {
        basePrice = toNum(section.price);
        label = `Seção: ${section.name}`;
      }
    }
    
    if (basePrice === 0 && label === '') return;

    const qty = Math.max(1, ticketQuantity || 1);
    const unitPrice = Math.max(0, basePrice - toNum(discountValue));
    const totalPrice = unitPrice * qty;
    const normMethod = (selectedPaymentMethod || 'DINHEIRO').toUpperCase().replace(/[ ]/g, '_');

    // Additional validations and deduction for VT / IMPCARD
    if (normMethod === 'IMPCARD' || normMethod === 'VALE_TRANSPORTE') {
        if (!paymentDetails.cardOrCpf) {
            addToast("Por favor, informe o Número do Cartão ou CPF para Vale Transporte.", "error");
            return;
        }
        try {
            const cards = await db.getImpCards();
            const card = cards.find((c: any) => c.number === paymentDetails.cardOrCpf || c.cpf === paymentDetails.cardOrCpf);
            if (card) {
                if (toNum(card.balance) < totalPrice) {
                    addToast(`Saldo insuficiente no cartão VT (Saldo: R$ ${formatFixed(card.balance)})`, "error");
                    return;
                }
                await db.update('imp_cards', { ...card, balance: toNum(card.balance) - totalPrice });
            }
        } catch (e) {
            console.warn("Não foi possível debitar saldo do cartão:", e);
        }
    }

    // Create persistent TicketSale record
    try {
        const newSale: Partial<TicketSale> = {
            trip_id: activeTrip.id,
            passenger_name: qty > 1 ? `Embarque Bordo (${qty}x)` : `Embarque Bordo (${currentUser?.name || 'Cobrador'})`,
            seat_number: qty,
            payment_method: normMethod as any,
            total_price: totalPrice,
            status: 'boarded',
            seller_name: currentUser?.name || 'Cobrador',
            created_at: new Date().toISOString(),
            system_id: currentUser?.system_id,
            section_origin: sectionIndex !== -1 && sectionIndex !== undefined && route.sections?.[sectionIndex] ? route.sections[sectionIndex].origin : route.origin,
            section_destination: sectionIndex !== -1 && sectionIndex !== undefined && route.sections?.[sectionIndex] ? route.sections[sectionIndex].destination : route.destination
        };

        const createdSale = await db.create('ticket_sales', newSale);
        if (createdSale) {
            setTickets(prev => [...prev, createdSale]);
        }
    } catch (err) {
        console.error("Erro ao registrar venda de passagem a bordo:", err);
    }

    addToast(`${label} ${qty > 1 ? `(${qty}x) ` : ''}(${normMethod.replace(/_/g, ' ')}) R$ ${formatFixed(totalPrice)} registrada com sucesso!`, 'success');
    
    const updateData: Partial<Trip> = { ...activeTrip };
    
    // Contabilização rigorosa por forma de pagamento
    if (normMethod === 'DINHEIRO') {
        updateData.cash_total = toNum(activeTrip.cash_total) + totalPrice;
    } else if (normMethod === 'GRATUIDADE' || normMethod === 'GRATUITO') {
        updateData.gratuity_total = toNum(activeTrip.gratuity_total) + qty;
    } else {
        // Débito, Crédito, PIX, Vale Transporte, ImpCard contabilizam no faturamento digital/eletrônico
        updateData.card_pix_total = toNum(activeTrip.card_pix_total) + totalPrice;
    }

    // Maintain payment breakdown and counts
    const prevBreakdown = { ...(activeTrip.payment_breakdown || {}) };
    prevBreakdown[normMethod] = toNum(prevBreakdown[normMethod]) + totalPrice;
    updateData.payment_breakdown = prevBreakdown;

    const prevCounts = { ...(activeTrip.payment_counts || {}) };
    prevCounts[normMethod] = toNum(prevCounts[normMethod]) + qty;
    updateData.payment_counts = prevCounts;
    
    onUpdateTrip(updateData as Trip);
    
    // Reset payment details and quantity back to 1
    setPaymentDetails({ received: '', change: 0, cardOrCpf: '' });
    setCouponCode('');
    setDiscountValue(0);
    setTicketQuantity(1);
  };

  const isUrbanCurrentView = routes.find(r => r.id === activeTrip?.route_id)?.route_type === 'URBANO';

  const tutorialSteps = [
    {
      title: "Bem-Vindo ao Tutorial de Bordo!",
      description: "Olá, Motorista! Este é o seu espaço de trabalho digital. A partir de agora, daremos um tour rápido sobre como utilizar as ferramentas de viagem e comandar suas programações com facilidade.",
      icon: <Layout className="text-yellow-500" size={44} />,
    },
    {
      title: "Como Iniciar uma Viagem",
      description: "Localize a sua viagem programada na lista do dia. Clique no botão verde 'Iniciar Viagem'. Para itinerários Urbanos, certifique-se de preencher a roleta inicial na janela que se abrir, para poder despachar de forma correta.",
      icon: <Play className="text-emerald-500 animate-pulse" size={44} />,
    },
    {
      title: "Durante a Viagem",
      description: "Uma vez iniciada, a viagem estará com o status 'Em Rota'. Todas as estatísticas e vendas em tempo real serão sincronizadas para te dar suporte no caminho.",
      icon: <Navigation className="text-blue-500" size={44} />,
    },
    {
      title: "Como Finalizar sua Viagem",
      description: "Ao chegar ao destino final, clique no botão azul 'Finalizar Viagem'. Em trajetos urbanos, será aberta uma janela para preencher a roleta final e o faturamento do dia (dinheiro, pix, etc.). É super prático!",
      icon: <CheckCircle2 className="text-indigo-500" size={44} />,
    }
  ];

  const handleFinishTutorial = () => {
    if (currentUser?.id) {
      localStorage.setItem(`vialivre_driver_tutorial_completed_${currentUser.id}`, 'true');
    }
    setShowTutorial(false);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-24">
      <TripSelectionModal 
        isOpen={!!boardingMapTrip}
        onClose={() => setBoardingMapTrip(null)}
        trips={myTrips}
        routes={routes}
        vehicles={vehicles}
        currentUser={currentUser}
        activeTripId={activeTrip?.id || null}
        tickets={tickets}
        onStartTrip={handleStartTrip}
        onFinalizeSection={finalizeSection}
      />
      
      {/* Header de Boas-vindas */}
      <div className="bg-slate-900 text-white p-8 rounded-[2.5rem] border-4 border-yellow-400 shadow-2xl relative overflow-hidden">
        {currentUser?.license_validity && new Date(currentUser.license_validity) < new Date() && (
            <div className="absolute top-4 right-4 bg-red-600 text-white px-4 py-2 rounded-xl font-black text-[10px] uppercase animate-pulse shadow-lg flex items-center gap-2 z-20">
                <AlertTriangle size={14} /> CNH VENCIDA
            </div>
        )}
        <div className="relative z-10">
          <p className="text-[10px] font-black uppercase tracking-[0.4em] text-yellow-400 mb-2">Painel do Colaborador - {currentUser?.role === 'ADMIN' ? 'ADMINISTRADOR' : (currentUser?.job_title || 'Motorista')}</p>
          <h2 className="text-3xl font-black uppercase italic tracking-tighter mb-1">Olá, {currentUser?.full_name?.split(' ')[0]}</h2>
          <div className="flex flex-wrap gap-4 mt-4">
              <div className="bg-white/10 px-4 py-2 rounded-xl backdrop-blur-sm border border-white/10">
                  <p className="text-[8px] font-black text-yellow-400 uppercase mb-1">Matrícula</p>
                  <p className="text-sm font-black italic">{currentUser?.registration_id || 'N/A'}</p>
              </div>
              <div className="bg-white/10 px-4 py-2 rounded-xl backdrop-blur-sm border border-white/10">
                  <p className="text-[8px] font-black text-yellow-400 uppercase mb-1">Ponto Focal</p>
                  <p className="text-sm font-black italic">
                      {(() => {
                          const userCompany = companies.find(c => c.id === currentUser?.company_id);
                          return userCompany?.nome_fantasia || userCompany?.name || currentUser?.unidade || 'Central';
                      })()}
                  </p>
              </div>
              {(jobRole === 'URBANO' || jobRole === 'RODOVIARIO') && (
                  <div className="bg-white/10 px-4 py-2 rounded-xl backdrop-blur-sm border border-white/10">
                      <p className="text-[8px] font-black text-yellow-400 uppercase mb-1">CNH ({currentUser?.license_type || 'N/A'})</p>
                      <p className="text-sm font-black italic">{currentUser?.license_validity ? new Date(currentUser.license_validity).toLocaleDateString('pt-BR') : 'Sem data'}</p>
                  </div>
              )}
          </div>
        </div>
        <BusFront size={120} className="absolute -right-8 -bottom-8 text-white/5 rotate-12" />
      </div>

      {/* Seletor de Data */}
      <div className="flex bg-white dark:bg-zinc-900 p-4 rounded-[2rem] border border-slate-100 dark:border-zinc-800 shadow-sm items-center gap-4">
        <Calendar className="text-yellow-500" size={24} />
        <div className="flex-1">
          <p className="text-[8px] font-black text-slate-400 uppercase mb-1 ml-1">Data da Escala</p>
          <input 
            type="date" 
            className="w-full bg-transparent font-black text-slate-900 dark:text-white outline-none"
            value={filterDate || ''}
            onChange={e => setFilterDate(e.target.value)}
          />
        </div>
      </div>

      {/* Alerta de Viagem Ativa */}
      <AnimatePresence>
        {activeTrip && (
          <div className="space-y-4">
             <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-emerald-500 text-white p-6 rounded-[2rem] shadow-xl flex items-center justify-between border-2 border-emerald-400"
            >
                <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center animate-pulse">
                    <Play size={24} fill="white" />
                </div>
                <div>
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-80 mb-1">Viagem em Curso</p>
                    <h3 className="text-xl font-black uppercase italic leading-none">
                    {routes.find(r => r.id === activeTrip.route_id)?.prefixo_linha}
                    </h3>
                </div>
                </div>
                <div className="flex gap-2">
                    {jobRole === 'RODOVIARIO' && (
                        <button 
                            onClick={() => setBoardingMapTrip(activeTrip)}
                            className="bg-white text-emerald-600 px-6 py-3 rounded-xl font-black uppercase text-[10px] tracking-widest shadow-lg hover:bg-slate-100 transition-all flex items-center gap-2"
                        >
                            <Ticket size={14} /> Mapa
                        </button>
                    )}
                    {!isFiscalOrAdmin && (
                      <button 
                        onClick={() => handleEndTrip(activeTrip)}
                        className="bg-white text-emerald-600 px-6 py-3 rounded-xl font-black uppercase text-[10px] tracking-widest shadow-lg hover:bg-slate-100 transition-all flex items-center gap-2"
                      >
                        <Square size={14} fill="currentColor" /> Finalizar
                      </button>
                    )}
                </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Seção do Cobrador */}
      {jobRole === 'COBRADOR' && activeTrip && (
          <div className="bg-white dark:bg-zinc-900 p-8 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-xl space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                      <h3 className="text-xl font-black uppercase italic tracking-tighter text-slate-900 dark:text-white">Registro de Passagem (Cobrador)</h3>
                      <p className="text-[10px] font-bold text-slate-400 uppercase">Linha {routes.find(r => r.id === activeTrip.route_id)?.prefixo_linha} - {routes.find(r => r.id === activeTrip.route_id)?.destination}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-2 text-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2 rounded-2xl border border-emerald-100 dark:border-emerald-900/40">
                          <DollarSign size={16} />
                          <span className="text-xs font-black uppercase tracking-wider">
                            Total: R$ {formatFixed(toNum(activeTrip.cash_total) + toNum(activeTrip.card_pix_total))}
                          </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-zinc-800 px-3 py-2 rounded-2xl text-[10px] font-bold">
                          <Ticket size={14} />
                          <span>{tickets.filter(t => t.trip_id === activeTrip.id).length} Passagens</span>
                      </div>
                  </div>
              </div>

              {/* Payment Methods Breakdown Badges */}
              {((activeTrip.payment_breakdown && Object.keys(activeTrip.payment_breakdown).length > 0) || toNum(activeTrip.cash_total) > 0 || toNum(activeTrip.card_pix_total) > 0) && (
                  <div className="p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-2xl border border-slate-100 dark:border-zinc-800">
                      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                          <Wallet size={12} className="text-yellow-500"/>
                          Resumo por Forma de Pagamento
                      </p>
                      <div className="flex flex-wrap gap-2">
                          {activeTrip.payment_breakdown && Object.keys(activeTrip.payment_breakdown).length > 0 ? (
                              Object.entries(activeTrip.payment_breakdown).map(([method, val]) => (
                                  <div key={method} className="flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-zinc-900 rounded-xl border border-slate-200/80 dark:border-zinc-700 shadow-sm text-xs">
                                      <span className="text-[9px] font-black uppercase text-slate-500">{method.replace(/_/g, ' ')}:</span>
                                      <span className="font-black text-emerald-600 dark:text-emerald-400">R$ {formatFixed(val)}</span>
                                      {activeTrip.payment_counts?.[method] !== undefined && (
                                          <span className="text-[8px] bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded font-bold text-slate-400">
                                              {activeTrip.payment_counts[method]}x
                                          </span>
                                      )}
                                  </div>
                              ))
                          ) : (
                              <>
                                  <div className="flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-zinc-900 rounded-xl border border-slate-200/80 dark:border-zinc-700 shadow-sm text-xs">
                                      <span className="text-[9px] font-black uppercase text-slate-500">DINHEIRO:</span>
                                      <span className="font-black text-emerald-600 dark:text-emerald-400">R$ {formatFixed(activeTrip.cash_total)}</span>
                                  </div>
                                  <div className="flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-zinc-900 rounded-xl border border-slate-200/80 dark:border-zinc-700 shadow-sm text-xs">
                                      <span className="text-[9px] font-black uppercase text-slate-500">DIGITAL / CARTÃO:</span>
                                      <span className="font-black text-indigo-600 dark:text-indigo-400">R$ {formatFixed(activeTrip.card_pix_total)}</span>
                                  </div>
                              </>
                          )}
                          {toNum(activeTrip.gratuity_total) > 0 && (
                              <div className="flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-zinc-900 rounded-xl border border-slate-200/80 dark:border-zinc-700 shadow-sm text-xs">
                                  <span className="text-[9px] font-black uppercase text-slate-500">GRATUIDADES:</span>
                                  <span className="font-black text-amber-600 dark:text-amber-400">{activeTrip.gratuity_total} pax</span>
                              </div>
                          )}
                      </div>
                  </div>
              )}
              
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Trecho da Viagem</label>
                      {(() => {
                        const r = routes.find(rt => rt.id === activeTrip.route_id);
                        const opts = [
                          ...(r ? [{
                            value: '-1',
                            label: `${r.origin} » ${r.destination} (INTEGRAL - R$ ${formatFixed(r.price)})`
                          }] : []),
                          ...((r?.sections || []).map((s, idx) => ({
                            value: String(idx),
                            label: `${s.origin} » ${s.destination} (R$ ${formatFixed(s.price)})`
                          })))
                        ];
                        return (
                          <SearchableSelect
                            value={String(activeTrip.current_section_index ?? -1)}
                            onChange={(val) => onUpdateTrip({ ...activeTrip, current_section_index: Number(val) })}
                            buttonClassName="w-full px-4 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl font-black text-xs text-slate-900 dark:text-white border-2 border-yellow-400/70 dark:border-zinc-700 outline-none focus:border-yellow-400"
                            searchPlaceholder="Pesquisar trecho..."
                            options={opts}
                          />
                        );
                      })()}
                  </div>

                  <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Forma de Pagamento</label>
                      <SearchableSelect
                        value={selectedPaymentMethod}
                        onChange={(val) => {
                          setSelectedPaymentMethod(val);
                          if (val === 'IMPCARD' || val === 'VALE_TRANSPORTE') {
                            setVtInputTemp(paymentDetails.cardOrCpf || '');
                            setShowVTPrompt(true);
                          }
                        }}
                        buttonClassName="w-full px-4 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl font-black text-xs text-slate-900 dark:text-white border-2 border-yellow-400/70 dark:border-zinc-700 outline-none focus:border-yellow-400"
                        searchPlaceholder="Pesquisar forma de pagamento..."
                        options={
                          ticketingConfig?.payment_methods?.map((m: string) => ({
                            value: m.toUpperCase().replace(/[ ]/g, '_'),
                            label: m.toUpperCase().replace(/_/g, ' ')
                          })) || [
                            { value: 'DINHEIRO', label: 'DINHEIRO' },
                            { value: 'PIX', label: 'PIX' },
                            { value: 'CREDITO', label: 'CARTÃO CRÉDITO' },
                            { value: 'DEBITO', label: 'CARTÃO DÉBITO' },
                            { value: 'VALE_TRANSPORTE', label: 'VALE TRANSPORTE' },
                            { value: 'IMPCARD', label: 'IMPCARD (VT)' },
                            { value: 'GRATUIDADE', label: 'GRATUIDADE' }
                          ]
                        }
                      />
                  </div>

                  {/* Seletor de Quantidade de Passagens */}
                  <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Qtd. de Passagens</label>
                      <div className="flex items-center justify-between bg-slate-50 dark:bg-zinc-800 rounded-2xl border-2 border-slate-100 dark:border-zinc-700 p-1.5 h-[58px]">
                          <button 
                            type="button"
                            onClick={() => setTicketQuantity(prev => Math.max(1, prev - 1))}
                            className="w-10 h-10 rounded-xl bg-white dark:bg-zinc-700 text-slate-900 dark:text-white font-black text-lg hover:bg-slate-200 dark:hover:bg-zinc-600 flex items-center justify-center transition-colors shadow-sm active:scale-95 shrink-0"
                            title="Diminuir quantidade"
                          >
                            -
                          </button>
                          <div className="flex flex-col items-center justify-center px-1">
                              <span className="text-lg font-black text-slate-900 dark:text-white leading-none">{ticketQuantity}</span>
                              <span className="text-[7.5px] font-bold text-slate-400 uppercase tracking-wider">
                                {ticketQuantity === 1 ? 'passagem' : 'passagens'}
                              </span>
                          </div>
                          <button 
                            type="button"
                            onClick={() => setTicketQuantity(prev => Math.min(50, prev + 1))}
                            className="w-10 h-10 rounded-xl bg-yellow-400 text-slate-950 font-black text-lg hover:bg-yellow-300 flex items-center justify-center transition-colors shadow-sm active:scale-95 shrink-0"
                            title="Aumentar quantidade"
                          >
                            +
                          </button>
                      </div>
                  </div>

                  {/* Cupom de Desconto com ajuste perfeito de margem */}
                  <div className="col-span-1 min-w-0">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Cupom de Desconto</label>
                      <div className="flex items-center rounded-2xl border-2 border-slate-100 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 p-1 overflow-hidden focus-within:border-yellow-400 transition-colors h-[58px] min-w-0">
                        <input 
                            placeholder="CÓDIGO"
                            className="min-w-0 flex-1 px-3 py-2 bg-transparent font-black text-xs text-slate-900 dark:text-white border-none outline-none uppercase placeholder:text-slate-400"
                            value={couponCode}
                            onChange={(e) => setCouponCode(e.target.value)}
                        />
                        <button 
                            type="button"
                            onClick={handleApplyCoupon}
                            className="px-4 py-2.5 bg-slate-900 dark:bg-yellow-400 hover:bg-slate-800 dark:hover:bg-yellow-300 text-white dark:text-slate-950 rounded-xl font-black uppercase text-[10px] tracking-wider shrink-0 active:scale-95 transition-all shadow-sm"
                        >
                            Aplicar
                        </button>
                      </div>
                      {ticketingConfig?.active_coupons && ticketingConfig.active_coupons.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                              {ticketingConfig.active_coupons.slice(0, 2).map((c: any) => (
                                  <button 
                                    type="button"
                                    key={c.code}
                                    onClick={() => { setCouponCode(c.code); }}
                                    className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-[8px] font-bold text-indigo-600 rounded border border-indigo-100 dark:border-indigo-800 uppercase"
                                  >
                                      {c.code} ({c.type === 'PERCENT' ? `${c.discount}%` : `R$ ${c.discount}`})
                                  </button>
                              ))}
                          </div>
                      )}
                  </div>
              </div>

              {/* Informações de Troco ou Cartão VT quando aplicável */}
              {selectedPaymentMethod === 'DINHEIRO' && (
                  <div className="p-4 bg-slate-50 dark:bg-zinc-800/60 rounded-2xl border border-slate-100 dark:border-zinc-700/60">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-1">Valor Recebido do Passageiro (Cálculo de Troco)</label>
                      <div className="flex flex-col sm:flex-row gap-3 items-center">
                          <div className="relative flex-1 w-full">
                              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">R$</span>
                              <input 
                                type="number" 
                                placeholder="0.00"
                                className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 rounded-xl font-black text-slate-900 dark:text-white border-2 border-slate-200 dark:border-zinc-700 outline-none focus:border-yellow-400"
                                value={paymentDetails.received}
                                onChange={(e) => {
                                    const received = e.target.value;
                                    const route = routes.find(r => r.id === activeTrip.route_id);
                                    const unitPrice = activeTrip.current_section_index === -1 ? toNum(route?.price) : toNum(route?.sections?.[activeTrip.current_section_index || 0]?.price);
                                    const totalToPay = Math.max(0, unitPrice - toNum(discountValue)) * Math.max(1, ticketQuantity);
                                    const receivedNum = toNum(received);
                                    setPaymentDetails({
                                        ...paymentDetails,
                                        received,
                                        change: receivedNum > totalToPay ? receivedNum - totalToPay : 0
                                    });
                                }}
                              />
                          </div>
                          {toNum(paymentDetails.change) > 0 && (
                              <div className="bg-yellow-400 text-slate-950 px-6 py-3 rounded-xl font-black text-sm flex items-center justify-center whitespace-nowrap shadow-sm border border-yellow-500">
                                  Troco: R$ {formatFixed(paymentDetails.change)}
                              </div>
                          )}
                      </div>
                  </div>
              )}

              {(selectedPaymentMethod === 'IMPCARD' || selectedPaymentMethod === 'VALE_TRANSPORTE') && (
                  <div className="p-4 bg-slate-50 dark:bg-zinc-800/60 rounded-2xl border border-slate-100 dark:border-zinc-700/60">
                      <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-1">Número do Cartão ou CPF do Titular (VT)</label>
                      <input 
                        type="text" 
                        placeholder="000.000.000-00 ou Número do Cartão"
                        className="w-full px-5 py-3 bg-white dark:bg-zinc-900 rounded-xl font-black text-slate-900 dark:text-white border-2 border-slate-200 dark:border-zinc-700 outline-none focus:border-yellow-400"
                        value={paymentDetails.cardOrCpf}
                        onChange={(e) => setPaymentDetails({...paymentDetails, cardOrCpf: e.target.value})}
                      />
                  </div>
              )}
              
              <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                {!isFiscalOrAdmin ? (
                  <>
                    <button 
                      onClick={handleRegisterPassage}
                      className="w-full sm:flex-1 py-5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2"
                    >
                       <DollarSign size={14} /> Registrar {ticketQuantity > 1 ? `${ticketQuantity} Passagens` : 'Passagem'}
                    </button>

                    {isLastTripForConductor ? (
                      <button 
                        onClick={() => handleEndTrip(activeTrip)}
                        className="w-full sm:flex-1 py-5 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2 border-2 border-slate-700"
                      >
                         <CheckCircle2 size={14} /> Fechar Caixa (Última Viagem)
                      </button>
                    ) : (
                      <button 
                        type="button"
                        onClick={() => {
                          const lastT = conductorTrips[conductorTrips.length - 1];
                          addToast(`O Fechamento de Caixa só é realizado na última viagem da sua escala de hoje (${lastT?.departure_time || 'última'}).`, "warning");
                        }}
                        className="w-full sm:flex-1 py-5 bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 rounded-2xl font-black uppercase text-[9px] tracking-widest cursor-not-allowed border-2 border-dashed border-slate-300 dark:border-zinc-700 flex items-center justify-center gap-2 opacity-80"
                        title="Fechamento de Caixa bloqueado até a última viagem associada"
                      >
                         <Square size={14} /> Fechar Caixa (Apenas na Última Viagem)
                      </button>
                    )}
                  </>
                ) : (
                  <div className="w-full py-4 bg-slate-100 dark:bg-zinc-800 text-slate-500 rounded-2xl font-black uppercase text-[10px] tracking-widest text-center flex items-center justify-center gap-2">
                    <Eye size={14} /> Modo Fiscal de Pátio / Supervisão — Visualização de Caixa e Vendas (Sem Ação Operacional)
                  </div>
                )}
              </div>

              {/* Recent Onboard Ticket Sales */}
              {tickets.filter(t => t.trip_id === activeTrip.id).length > 0 && (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800">
                      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                          <Ticket size={12} className="text-emerald-500" />
                          Últimas Passagens Registradas Nesta Viagem
                      </p>
                      <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                          {tickets.filter(t => t.trip_id === activeTrip.id).slice(-5).reverse().map((sale, idx) => (
                              <div key={sale.id || idx} className="p-3 bg-slate-50 dark:bg-zinc-800/60 rounded-xl flex items-center justify-between text-xs border border-slate-100 dark:border-zinc-800">
                                  <div className="flex items-center gap-2">
                                      <span className="w-6 h-6 rounded-lg bg-emerald-100 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center font-black text-[10px]">
                                          #{idx + 1}
                                      </span>
                                      <div>
                                          <p className="font-black text-slate-800 dark:text-slate-200 uppercase text-[10px]">
                                              {(sale as any).origin || 'Origem'} » {(sale as any).destination || 'Destino'}
                                          </p>
                                          <p className="text-[9px] text-slate-400 font-bold uppercase">
                                              Forma: {sale.payment_method?.replace(/_/g, ' ') || 'DINHEIRO'}
                                          </p>
                                      </div>
                                  </div>
                                  <div className="text-right">
                                      <span className="font-black text-emerald-600 dark:text-emerald-400">
                                          R$ {formatFixed(sale.total_price)}
                                      </span>
                                  </div>
                              </div>
                          ))}
                      </div>
                  </div>
              )}

              {/* Payment Methods Display */}
              <div className="mt-3 flex flex-wrap gap-2 px-2">
                {routes.find(r => r.id === activeTrip.route_id)?.payment_methods_accepted?.map((method, idx) => {
                  const iconMap: Record<string, any> = {
                    'DINHEIRO': <DollarSign size={10} />,
                    'PIX': <Hash size={10} />,
                    'CREDITO': <CreditCard size={10} />,
                    'DEBITO': <CreditCard size={10} />,
                    'IMPCARD': <CreditCard size={10} />,
                    'VALE_TRANSPORTE': <CreditCard size={10} />,
                    'CARD': <CreditCard size={10} />
                  };
                  return (
                    <div key={idx} className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-zinc-800 rounded-full border border-slate-200 dark:border-zinc-700">
                      <span className="text-yellow-600">{iconMap[method.toUpperCase().replace(/[ ]/g, '_')] || <DollarSign size={10} />}</span>
                      <span className="text-[8px] font-black uppercase text-slate-500 dark:text-slate-400">{method}</span>
                    </div>
                  );
                })}
              </div>
          </div>
      )}

      {/* Lista de Viagens do Dia */}
      <div className="space-y-4">
        <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-4 mb-2 flex items-center gap-2">
          <ClipboardList size={14} /> Minha Escala de Hoje
        </h3>

        {myTrips.length === 0 ? (
          <div className="bg-white dark:bg-zinc-900 p-12 rounded-[2.5rem] border-2 border-dashed border-slate-200 dark:border-zinc-800 text-center">
            <div className="w-16 h-16 bg-slate-50 dark:bg-zinc-800 rounded-full flex items-center justify-center mx-auto mb-4">
              <Calendar size={32} className="text-slate-300" />
            </div>
            <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">Nenhuma viagem escalada para este dia.</p>
          </div>
        ) : (
          <div className="grid gap-4">
            {myTrips.map(trip => {
              const route = routes.find(r => r.id === trip.route_id);
              const vehicle = vehicles.find(v => v.prefix === trip.bus_number);
              const isUrban = route?.route_type === 'URBANO';
              
              return (
                <motion.div 
                  key={trip.id}
                  layout
                  className={`bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm relative overflow-hidden transition-all ${
                    trip.status === 'Em Rota' ? 'ring-2 ring-emerald-500' : 
                    trip.status === 'Concluída' ? 'opacity-60 bg-slate-50' : ''
                  }`}
                >
                  <div className="flex items-start justify-between mb-6">
                    <div className="flex items-center gap-4">
                      <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shadow-inner ${
                        trip.status === 'Em Rota' ? 'bg-emerald-500 text-white' :
                        trip.status === 'Concluída' ? 'bg-slate-200 text-slate-400' :
                        'bg-yellow-400 text-slate-900'
                      }`}>
                        <BusFront size={28} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{route?.prefixo_linha}</span>
                          {isUrban && <span className="bg-blue-100 text-blue-600 px-2 py-0.5 rounded text-[8px] font-black uppercase">Urbano</span>}
                        </div>
                        <h4 className="text-lg font-black font-mono tracking-tighter text-slate-900 dark:text-white uppercase leading-tight">
                          {route?.origin} <ArrowRight className="inline mx-1" size={14} /> {route?.destination}
                        </h4>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Partida</p>
                      <p className="text-xl font-black text-slate-900 dark:text-white">{trip.departure_time}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 mb-3">
                    <div className="bg-slate-50 dark:bg-zinc-800 p-4 rounded-2xl border border-slate-100 dark:border-zinc-700">
                      <p className="text-[8px] font-black text-slate-400 uppercase mb-1">Viatura</p>
                      <div className="flex items-center gap-2">
                        <Hash size={14} className="text-yellow-600" />
                        <span className="text-sm font-black text-slate-900 dark:text-white">{trip.bus_number}</span>
                        <span className="text-[9px] font-bold text-slate-400 uppercase">{vehicle?.type}</span>
                      </div>
                    </div>
                    <div className="bg-slate-50 dark:bg-zinc-800 p-4 rounded-2xl border border-slate-100 dark:border-zinc-700">
                      <p className="text-[8px] font-black text-slate-400 uppercase mb-1">{jobRole === 'RODOVIARIO' ? 'Assentos' : 'Roleta'}</p>
                      <div className="flex items-center gap-2">
                        <UserIcon size={14} className="text-yellow-600" />
                        <span className="text-sm font-black text-slate-900 dark:text-white">
                          {jobRole === 'RODOVIARIO' ? `${trip.occupied_seats || 0}/${vehicle?.capacity || 40}` : (trip.initial_turnstile || '---')}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-50 dark:bg-zinc-800/80 p-3.5 rounded-2xl border border-slate-100 dark:border-zinc-700/60 mb-5 space-y-1.5 text-[10px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-zinc-300 font-bold uppercase">Fiscal:</span>
                      <span className="font-black text-slate-900 dark:text-zinc-100">{trip.fiscal_name || 'Não atribuído'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-zinc-300 font-bold uppercase">Motorista:</span>
                      <span className="font-black text-slate-900 dark:text-zinc-100">{trip.driver_name || 'Não atribuído'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-zinc-300 font-bold uppercase">Cobrador:</span>
                      <span className="font-black text-slate-900 dark:text-zinc-100">{trip.conductor_name || 'Não atribuído'}</span>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    {jobRole === 'RODOVIARIO' && (
                      <button 
                        onClick={() => setBoardingMapTrip(trip)}
                        className="flex-1 py-4 bg-white dark:bg-zinc-800 text-slate-900 dark:text-white border-2 border-slate-900 dark:border-zinc-700 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2 hover:bg-slate-50 transition-all"
                      >
                        <UserIcon size={16} /> Mapa
                      </button>
                    )}

                    {isFiscalOrAdmin ? (
                      <div className="w-full flex items-center justify-center">
                        <div className="w-full py-3.5 bg-slate-100 dark:bg-zinc-800 text-slate-500 rounded-2xl font-black uppercase text-[9px] tracking-widest flex items-center justify-center gap-2 border border-slate-200 dark:border-zinc-700">
                          <Eye size={14} /> Modo Supervisão / Fiscalização (Apenas Leitura)
                        </div>
                      </div>
                    ) : (
                      <>
                        {(trip.status === 'Agendada' || trip.status === 'Atrasada') && !activeTrip && (
                          <button 
                            onClick={() => handleStartTrip(trip)}
                            className="w-full py-4 bg-slate-900 hover:bg-black text-white rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-xl flex items-center justify-center gap-2 active:scale-95 transition-all"
                          >
                            <Play size={16} fill="white" /> Iniciar Viagem
                          </button>
                        )}
                        {(trip.status === 'Em Rota' || trip.status === 'Em Andamento') && (
                          <button 
                            onClick={() => handleEndTrip(trip)}
                            className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-xl flex items-center justify-center gap-2 active:scale-95 transition-all border-2 border-emerald-400"
                          >
                            <Square size={16} fill="white" /> Finalizar Viagem
                          </button>
                        )}
                        {trip.status === 'Concluída' && (
                          <div className="w-full py-4 bg-slate-100 dark:bg-zinc-800 text-slate-400 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center justify-center gap-2">
                            <CheckCircle2 size={16} /> Viagem Concluída
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {trip.status === 'Concluída' && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-zinc-800 grid grid-cols-2 gap-4">
                      <div className="text-center">
                        <p className="text-[8px] font-black text-slate-400 uppercase">Início</p>
                        <p className="text-xs font-black text-slate-600">{trip.actual_start_time || '--:--'}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[8px] font-black text-slate-400 uppercase">Término</p>
                        <p className="text-xs font-black text-slate-600">{trip.actual_end_time || '--:--'}</p>
                      </div>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de Fechamento / Início (Motorista/Cobrador) */}
      {checkinModal && (
        <div 
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[2000] flex items-center justify-center p-4"
            onKeyDown={(e) => {
                if (e.key === 'Enter') {
                    const form = e.currentTarget.querySelector('form');
                    const inputs = Array.from(form?.querySelectorAll('input, select') || []);
                    const currentIndex = inputs.indexOf(document.activeElement as any);
                    if (currentIndex > -1 && currentIndex < inputs.length - 1) {
                        (inputs[currentIndex + 1] as HTMLElement).focus();
                    } else if (formData.confirm) {
                        handleConfirmClosure();
                    }
                }
            }}
        >
          <motion.div 
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white dark:bg-zinc-900 w-full max-lg rounded-[2.5rem] shadow-2xl border border-slate-100 dark:border-zinc-800 overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className={`p-8 ${checkinModal.mode === 'start' ? 'bg-slate-900' : 'bg-emerald-600'} text-white text-center`}>
              <div className="w-16 h-16 bg-white/20 rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-xl border-4 border-white/20">
                <ClipboardList size={32} />
              </div>
              <h3 className="text-xl font-black uppercase italic tracking-tighter">
                {checkinModal.mode === 'start' ? 'Início de Viagem' : 'Fechamento de Viagem'}
              </h3>
              <p className="text-[10px] font-black opacity-60 uppercase mt-2 tracking-widest">
                {routes.find(r => r.id === checkinModal.trip.route_id)?.prefixo_linha} - Carro {checkinModal.trip.bus_number}
              </p>
            </div>

            <div className="p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1">
              <form className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="col-span-full bg-blue-50 dark:bg-blue-950/30 p-3.5 rounded-2xl border border-blue-200 dark:border-blue-900/40 flex items-center gap-3 text-blue-900 dark:text-blue-200 text-xs">
                    <Gauge size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <div>
                      <p className="font-black uppercase text-[10px] tracking-wider">Odômetro e Roleta Sincronizados com a Viatura #{checkinModal.trip.bus_number}</p>
                      <p className="text-[9px] font-bold opacity-80 mt-0.5">Valores recuperados automaticamente do cadastro do veículo. Por favor, confira se o valor do painel confere.</p>
                    </div>
                  </div>

                  {jobRole !== 'COBRADOR' && (
                    <>
                      <div className="col-span-1">
                          <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Odômetro (Km) *</label>
                          <div className="relative">
                              <Gauge className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
                              <input 
                                type="number" 
                                className="w-full pl-12 pr-6 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl font-black text-slate-900 dark:text-white border-2 border-transparent focus:border-yellow-400"
                                placeholder="000000"
                                value={formData.odometer || ''}
                                onChange={(e) => setFormData({...formData, odometer: e.target.value})}
                              />
                          </div>
                      </div>

                      <div className="col-span-1">
                          <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Combustível</label>
                          <div className="relative">
                              <Droplets className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
                              <SearchableSelect
                                value={formData.fuel || ''}
                                onChange={(val) => setFormData({ ...formData, fuel: val })}
                                buttonClassName="w-full pl-12 pr-4 py-4 bg-slate-50 dark:bg-zinc-800 rounded-2xl font-black text-slate-900 dark:text-white border-2 border-yellow-400/70 dark:border-zinc-700 focus:border-yellow-400 outline-none"
                                placeholder="Selecione..."
                                searchPlaceholder="Pesquisar nível..."
                                options={[
                                  { value: 'RESERVA', label: 'RESERVA' },
                                  { value: '1/4', label: '1/4' },
                                  { value: '1/2', label: '1/2' },
                                  { value: '3/4', label: '3/4' },
                                  { value: 'CHEIO', label: 'CHEIO' }
                                ]}
                              />
                          </div>
                      </div>
                    </>
                  )}

                  {(routes.find(r => r.id === checkinModal.trip.route_id)?.route_type === 'URBANO' || jobRole === 'COBRADOR' || jobRole === 'RODOVIARIO') && (
                      <div className={`col-span-full ${jobRole === 'COBRADOR' ? '' : 'bg-slate-50 dark:bg-zinc-800/50 p-6 rounded-3xl border border-slate-100 dark:border-zinc-700'} space-y-4`}>
                           <div className={`grid grid-cols-1 ${jobRole === 'COBRADOR' ? '' : 'md:grid-cols-2'} gap-4`}>
                                {(routes.find(r => r.id === checkinModal.trip.route_id)?.route_type === 'URBANO' || jobRole === 'COBRADOR') && (
                                    <div className={jobRole === 'COBRADOR' ? 'col-span-full' : ''}>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-3 ml-2 flex items-center gap-2">
                                            <Hash size={14} className="text-indigo-500"/>
                                            Número da Roleta (Catraca) *
                                        </label>
                                        <input 
                                            type="number" 
                                            className="w-full px-8 py-6 bg-slate-50 dark:bg-zinc-800 rounded-3xl font-black text-slate-900 dark:text-white border-4 border-indigo-100 dark:border-indigo-900/30 text-3xl text-center outline-none focus:border-indigo-500 shadow-inner"
                                            placeholder="000000"
                                            value={formData.turnstile || ''}
                                            onChange={(e) => setFormData({...formData, turnstile: e.target.value})}
                                            autoFocus={jobRole === 'COBRADOR'}
                                        />
                                    </div>
                                )}
                                {jobRole === 'RODOVIARIO' && (
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-2 ml-2">Nº do Bilhete</label>
                                        <input 
                                            type="text" 
                                            className="w-full px-6 py-4 bg-white dark:bg-zinc-800 rounded-2xl font-black text-slate-900 dark:text-white border-2 border-transparent focus:border-yellow-400"
                                            placeholder="A-000000"
                                            value={formData.ticketNumber || ''}
                                            onChange={(e) => setFormData({...formData, ticketNumber: e.target.value})}
                                        />
                                    </div>
                                )}
                                {checkinModal.mode === 'end' && (routes.find(r => r.id === checkinModal.trip.route_id)?.route_type === 'URBANO' || jobRole === 'COBRADOR') && (
                                    <div className="col-span-full space-y-4 pt-2">
                                        <div className="flex items-center justify-between">
                                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                                <Wallet size={14} className="text-yellow-500"/>
                                                Fechamento de Valores por Meio de Pagamento
                                            </p>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                                            {/* Iterate through configured methods or breakdown keys */}
                                            {(() => {
                                                const route = routes.find(r => r.id === checkinModal.trip.route_id);
                                                const methods = Array.from(new Set([
                                                    ...(route?.payment_methods_accepted || ticketingConfig?.payment_methods || ['DINHEIRO', 'PIX', 'CREDITO', 'DEBITO', 'VALE_TRANSPORTE', 'IMPCARD']),
                                                    ...Object.keys(formData.breakdown || {})
                                                ])).map(m => m.toUpperCase().replace(/[ ]/g, '_'));

                                                return methods.map(method => {
                                                    const val = formData.breakdown?.[method] !== undefined ? formData.breakdown[method] : (method === 'DINHEIRO' ? (formData.cash || '') : '');
                                                    return (
                                                        <div key={method} className="p-3 bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                            <label className="block text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase mb-1 truncate">
                                                                {method.replace(/_/g, ' ')}
                                                            </label>
                                                            <div className="relative">
                                                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400">R$</span>
                                                                <input 
                                                                    type="number" 
                                                                    step="0.01"
                                                                    className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-zinc-900 rounded-xl font-black text-slate-900 dark:text-white border-2 border-transparent focus:border-yellow-400 text-sm outline-none"
                                                                    placeholder="0.00"
                                                                    value={val}
                                                                    onChange={(e) => {
                                                                        const numVal = e.target.value;
                                                                        const newBreakdown = { ...(formData.breakdown || {}), [method]: numVal };
                                                                        
                                                                        // Also sync cash and cardPix
                                                                        let cash = Number(newBreakdown['DINHEIRO'] || 0);
                                                                        let cardPix = 0;
                                                                        Object.entries(newBreakdown).forEach(([k, v]) => {
                                                                            if (k !== 'DINHEIRO' && k !== 'GRATUIDADE' && k !== 'GRATUITO') {
                                                                                cardPix += Number(v) || 0;
                                                                            }
                                                                        });

                                                                        setFormData({
                                                                            ...formData,
                                                                            breakdown: newBreakdown,
                                                                            cash: method === 'DINHEIRO' ? numVal : cash,
                                                                            cardPix: cardPix
                                                                        });
                                                                    }}
                                                                />
                                                            </div>
                                                        </div>
                                                    );
                                                });
                                            })()}

                                            <div className="p-3 bg-white dark:bg-zinc-800 rounded-2xl border border-slate-200 dark:border-zinc-700 shadow-sm">
                                                <label className="block text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase mb-1">
                                                    Gratuidades (Passageiros)
                                                </label>
                                                <div className="relative">
                                                    <input 
                                                        type="number" 
                                                        className="w-full px-3 py-2 bg-slate-50 dark:bg-zinc-900 rounded-xl font-black text-slate-900 dark:text-white border-2 border-transparent focus:border-yellow-400 text-sm outline-none"
                                                        placeholder="0"
                                                        value={formData.gratuity || ''}
                                                        onChange={(e) => setFormData({...formData, gratuity: e.target.value})}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                           </div>
                      </div>
                  )}

                  {jobRole !== 'COBRADOR' && (
                    <div className="col-span-full">
                        <div 
                          className={`p-6 rounded-3xl border-2 transition-all flex items-center gap-4 cursor-pointer ${formData.checklist ? 'bg-emerald-50 border-emerald-500 text-emerald-900' : 'bg-slate-50 border-slate-200 text-slate-400'}`}
                          onClick={() => setFormData({...formData, checklist: !formData.checklist})}
                        >
                            <CheckSquare className={formData.checklist ? 'text-emerald-500' : 'text-slate-300'} size={24} />
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-widest">Checklist de Saída OK</p>
                                <p className="text-[9px] font-bold opacity-60">Confirmo que o veículo está em condições ideais.</p>
                            </div>
                        </div>
                    </div>
                  )}

                  <div className="col-span-full mt-4">
                      <div 
                        className={`p-6 rounded-3xl border-2 transition-all flex items-center gap-4 cursor-pointer ${formData.confirm ? 'bg-yellow-50 border-yellow-500 text-slate-900' : 'bg-slate-50 border-slate-200 text-slate-400'}`}
                        onClick={() => setFormData({...formData, confirm: !formData.confirm})}
                      >
                          <AlertTriangle className={formData.confirm ? 'text-yellow-600' : 'text-slate-300'} size={24} />
                          <div>
                              <p className="text-[10px] font-black uppercase tracking-widest">Confirmação de Dados</p>
                              <p className="text-[9px] font-bold opacity-60">Declaro que todas as informações acima são verdadeiras.</p>
                          </div>
                      </div>
                  </div>
              </form>
            </div>

            <div className="p-8 border-t border-slate-100 dark:border-zinc-800 flex gap-4">
                <button 
                  onClick={() => setCheckinModal(null)}
                  className="flex-1 py-4 text-slate-400 font-black uppercase text-[10px] tracking-widest"
                >
                  Cancelar
                </button>
                <button 
                  onClick={handleConfirmClosure}
                  disabled={!formData.confirm}
                  className={`flex-[2] py-4 rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-xl active:scale-95 transition-all text-white ${formData.confirm ? (checkinModal.mode === 'start' ? 'bg-slate-900' : 'bg-emerald-600') : 'bg-slate-200 cursor-not-allowed'}`}
                >
                  Salvar {checkinModal.mode === 'start' ? 'Início' : 'Fechamento'}
                </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Modal de Mapa de Embarque (Rodoviário) foi substituído pelo TripSelectionModal acima */}

      {/* Onboarding Tutorial Mode */}
      <AnimatePresence>
        {showTutorial && (
          <div className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 z-[300] flex items-center justify-center p-4 backdrop-blur-md">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white dark:bg-zinc-950 w-full max-w-md rounded-[2.5rem] p-8 md:p-10 border-4 border-yellow-400 shadow-2xl flex flex-col items-center text-center relative max-h-[90vh] overflow-y-auto"
            >
              {/* Close Button / Absolute X */}
              <button 
                onClick={handleFinishTutorial} 
                className="absolute top-6 right-6 p-2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-100 rounded-full transition-all"
                title="Pular Tutorial"
              >
                <X size={20} />
              </button>

              {/* Step counter */}
              <div className="text-[9px] font-black tracking-widest text-yellow-600 dark:text-yellow-500 uppercase mb-6">
                Passo {tutorialStep + 1} de {tutorialSteps.length} • Tutorial de Bordo
              </div>

              {/* Animated Step Content */}
              <div className="flex flex-col items-center gap-6 flex-1 min-h-[220px]">
                <div className="w-20 h-20 rounded-[2rem] bg-slate-50 dark:bg-zinc-900 flex items-center justify-center shadow-inner border border-slate-100 dark:border-zinc-850">
                  {tutorialSteps[tutorialStep].icon}
                </div>
                
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-zinc-100 uppercase italic tracking-tight mb-2">
                    {tutorialSteps[tutorialStep].title}
                  </h3>
                  <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 leading-relaxed max-w-sm">
                    {tutorialSteps[tutorialStep].description}
                  </p>
                </div>
              </div>

              {/* Dots Progress Indicator */}
              <div className="flex gap-2.5 my-6 self-center">
                {tutorialSteps.map((_, idx) => (
                  <button
                    key={idx}
                    onClick={() => setTutorialStep(idx)}
                    className={`h-1.5 rounded-full transition-all ${tutorialStep === idx ? 'w-6 bg-yellow-400' : 'w-1.5 bg-slate-200 dark:bg-zinc-800'}`}
                  />
                ))}
              </div>

              {/* Navigation Actions */}
              <div className="flex w-full gap-3 mt-auto">
                {tutorialStep > 0 ? (
                  <button
                    onClick={() => setTutorialStep(prev => prev - 1)}
                    className="flex-1 py-3 bg-slate-100 dark:bg-zinc-900 hover:bg-slate-200 text-slate-600 dark:text-zinc-300 rounded-xl font-black uppercase text-[9px] tracking-widest transition-all"
                  >
                    Voltar
                  </button>
                ) : (
                  <button
                    onClick={handleFinishTutorial}
                    className="flex-1 py-3 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 font-black uppercase text-[9px] tracking-widest transition-all"
                  >
                    Pular
                  </button>
                )}

                {tutorialStep < tutorialSteps.length - 1 ? (
                  <button
                    onClick={() => setTutorialStep(prev => prev + 1)}
                    className="flex-[2] py-3 bg-yellow-400 hover:bg-yellow-500 text-slate-900 rounded-xl font-black uppercase text-[9px] tracking-widest shadow-lg shadow-yellow-500/10 transition-all active:scale-95 border-2 border-slate-950"
                  >
                    Avançar
                  </button>
                ) : (
                  <button
                    onClick={handleFinishTutorial}
                    className="flex-[2] py-3 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-black uppercase text-[9px] tracking-widest shadow-lg shadow-emerald-500/10 transition-all active:scale-95 border-2 border-slate-950"
                  >
                    Compreendido
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}

        {showVTPrompt && (
          <div className="fixed inset-0 bg-slate-900/60 dark:bg-black/70 z-[150] flex items-center justify-center p-4 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white dark:bg-zinc-950 w-full max-w-md p-8 rounded-[2.5rem] border-4 border-yellow-400 shadow-2xl space-y-6 text-center"
            >
              <div className="space-y-2">
                <span className="text-4xl inline-block animate-bounce mb-2">💳</span>
                <h3 className="text-xl font-black uppercase italic text-slate-900 dark:text-white">Vale Transporte</h3>
                <p className="text-[10px] text-slate-400 font-extrabold uppercase tracking-wider">Informe o CPF ou número do cartão do passageiro</p>
              </div>
              
              <input 
                type="text"
                autoFocus
                placeholder="000.000.000-00 ou Número"
                value={vtInputTemp}
                onChange={(e) => setVtInputTemp(e.target.value)}
                className="w-full px-6 py-5 bg-slate-50 dark:bg-zinc-800 rounded-2xl font-black text-center text-slate-900 dark:text-white border-2 border-yellow-400 outline-none"
              />
              
              <div className="flex gap-3">
                <button 
                  type="button"
                  onClick={() => {
                    setShowVTPrompt(false);
                    setSelectedPaymentMethod('DINHEIRO');
                  }}
                  className="flex-1 py-4 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-500 rounded-2xl font-black uppercase text-[10px]"
                >
                  Cancelar
                </button>
                <button 
                  type="button"
                  onClick={() => {
                    if (!vtInputTemp.trim()) {
                      addToast("Informe o CPF ou cartão do passageiro", "warning");
                      return;
                    }
                    setPaymentDetails({ ...paymentDetails, cardOrCpf: vtInputTemp });
                    setShowVTPrompt(false);
                    addToast("Vale Transporte validado!", "success");
                  }}
                  className="flex-1 py-4 bg-yellow-400 hover:bg-yellow-500 text-slate-900 rounded-2xl font-black uppercase text-[10px]"
                >
                  Confirmar
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default DriverView;
