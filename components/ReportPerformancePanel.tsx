import React, { useMemo, useState } from 'react';
import { BusRoute, Company, DriverLog, Trip, Vehicle } from '../types';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  Navigation,
  Route as RouteIcon,
  TrendingUp,
  Bus,
  BarChart3,
  PieChart as PieChartIcon
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { formatDate } from '../utils/dateFormatter';
import { formatFixed, toNum } from '../utils/number';

interface ReportPerformancePanelProps {
  trips: Trip[];
  routes: BusRoute[];
  companies: Company[];
  vehicles: Vehicle[];
  dailyLogs: DriverLog[];
  isLoadingLogs?: boolean;
}

const ON_TIME_TOLERANCE_MIN = 5;
const CHART_PALETTE = ['#10B981', '#3B82F6', '#EF4444', '#94A3B8'];
const KM_PALETTE = ['#EAB308', '#3B82F6', '#10B981', '#8B5CF6', '#F97316', '#06B6D4', '#EC4899', '#14B8A6'];

type PunctualityKind = 'ON_TIME' | 'EARLY' | 'LATE' | 'PENDING';

function parseTimeToMinutes(value?: string | null): number | null {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  // Match HH:mm or HH:mm:ss directly
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hhmm) {
    const h = Number(hhmm[1]);
    const m = Number(hhmm[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      return h * 60 + m;
    }
  }

  // Fallback: ISO timestamp
  const timePart = raw.match(/T(\d{2}):(\d{2})/);
  if (timePart) {
    const h = Number(timePart[1]);
    const m = Number(timePart[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      return h * 60 + m;
    }
  }

  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return parsed.getHours() * 60 + parsed.getMinutes();
  }
  return null;
}

function getPunctualityInfo(trip: Trip): {
  kind: PunctualityKind;
  label: string;
  diffMinutes: number | null;
  badgeClass: string;
} {
  const planned = parseTimeToMinutes(trip.departure_time);
  const actual = parseTimeToMinutes(trip.actual_start_time);

  if (actual === null || planned === null) {
    return {
      kind: 'PENDING',
      label: 'Aguardando',
      diffMinutes: null,
      badgeClass: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'
    };
  }

  let diff = actual - planned;
  // Handle midnight wrap-around cleanly (e.g. 23:55 -> 00:05)
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;

  if (diff > ON_TIME_TOLERANCE_MIN) {
    return {
      kind: 'LATE',
      label: 'Atrasado',
      diffMinutes: diff,
      badgeClass: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
    };
  }
  if (diff < -ON_TIME_TOLERANCE_MIN) {
    return {
      kind: 'EARLY',
      label: 'Adiantado',
      diffMinutes: diff,
      badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
    };
  }
  return {
    kind: 'ON_TIME',
    label: 'No Horário',
    diffMinutes: diff,
    badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
  };
}

function extractActualTimeLabel(value?: string | null): string {
  if (!value) return '—';
  const raw = String(value).trim();
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const iso = raw.match(/T(\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}:${iso[2]}`;
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return '—';
}

export const ReportPerformancePanel: React.FC<ReportPerformancePanelProps> = ({
  trips = [],
  routes = [],
  vehicles = [],
  dailyLogs = [],
  isLoadingLogs = false
}) => {
  const [kmDimension, setKmDimension] = useState<'vehicle' | 'line' | 'daily'>('vehicle');

  const analytics = useMemo(() => {
    let onTimeCount = 0;
    let earlyCount = 0;
    let lateCount = 0;
    let pendingCount = 0;
    let totalLateMinutes = 0;
    let totalSignedDiff = 0;
    let startedCount = 0;

    let totalKm = 0;
    let realOdometerKm = 0;
    let estimatedRouteKm = 0;
    let tripsWithRealKm = 0;
    let tripsWithAnyKm = 0;

    const linePunctualityMap: Record<
      string,
      { name: string; started: number; punctual: number; late: number; km: number }
    > = {};
    const vehicleKmMap: Record<string, { name: string; km: number; trips: number; realTrips: number }> = {};
    const dailyKmMap: Record<string, { date: string; name: string; km: number; trips: number }> = {};

    // Index driver logs by vehicle_id + date for mileage fallback when trip odometer is missing
    const logKmByVehicleDate = new Map<string, number>();
    const vehicleById = new Map<string, Vehicle>();
    vehicles.forEach((v) => vehicleById.set(v.id, v));

    dailyLogs.forEach((log) => {
      const startOdo = toNum(log.odometer_start);
      const endOdo = toNum(log.odometer_end);
      if (startOdo > 0 && endOdo > startOdo) {
        const delta = endOdo - startOdo;
        const veh = vehicleById.get(log.vehicle_id);
        const day = (log.created_at || '').slice(0, 10);
        if (veh?.prefix && day) {
          const key = `${veh.prefix}::${day}`;
          logKmByVehicleDate.set(key, (logKmByVehicleDate.get(key) || 0) + delta);
        }
      }
    });

    const consumedLogKeys = new Set<string>();

    const rows = trips.map((trip) => {
      const route = routes.find((r) => r.id === trip.route_id);
      const lineLabel = route
        ? `${route.prefixo_linha ? `[${route.prefixo_linha}] ` : ''}${route.destination || route.origin}`
        : 'Linha Geral';
      const p = getPunctualityInfo(trip);

      if (p.kind === 'PENDING') {
        pendingCount += 1;
      } else {
        startedCount += 1;
        totalSignedDiff += p.diffMinutes ?? 0;
        if (p.kind === 'ON_TIME') onTimeCount += 1;
        else if (p.kind === 'EARLY') earlyCount += 1;
        else if (p.kind === 'LATE') {
          lateCount += 1;
          totalLateMinutes += p.diffMinutes ?? 0;
        }
      }

      // Compute trip KM from prioritized real sources
      let tripKm = 0;
      let kmSource: 'ODOMETER' | 'LOG' | 'ROUTE' | 'NONE' = 'NONE';
      const initOdo = toNum(trip.initial_odometer);
      const finOdo = toNum(trip.final_odometer);

      if (initOdo > 0 && finOdo > initOdo) {
        tripKm = finOdo - initOdo;
        kmSource = 'ODOMETER';
        realOdometerKm += tripKm;
        tripsWithRealKm += 1;
      } else {
        const logKey = `${trip.bus_number}::${trip.trip_date}`;
        const logDelta = logKmByVehicleDate.get(logKey) || 0;
        if (logDelta > 0 && !consumedLogKeys.has(logKey)) {
          consumedLogKeys.add(logKey);
          tripKm = logDelta;
          kmSource = 'LOG';
          realOdometerKm += tripKm;
          tripsWithRealKm += 1;
        } else if (toNum(route?.distance_km) > 0 && (trip.finished || trip.actual_start_time || trip.status === 'Concluída' || trip.status === 'Em Rota')) {
          tripKm = toNum(route?.distance_km);
          kmSource = 'ROUTE';
          estimatedRouteKm += tripKm;
        }
      }

      if (tripKm > 0) {
        totalKm += tripKm;
        tripsWithAnyKm += 1;
      }

      // Aggregations
      if (!linePunctualityMap[lineLabel]) {
        linePunctualityMap[lineLabel] = { name: lineLabel, started: 0, punctual: 0, late: 0, km: 0 };
      }
      if (p.kind !== 'PENDING') {
        linePunctualityMap[lineLabel].started += 1;
        if (p.kind === 'ON_TIME' || p.kind === 'EARLY') {
          linePunctualityMap[lineLabel].punctual += 1;
        } else {
          linePunctualityMap[lineLabel].late += 1;
        }
      }
      linePunctualityMap[lineLabel].km += tripKm;

      const vtrKey = trip.bus_number ? `#${trip.bus_number}` : 'Sem VTR';
      if (!vehicleKmMap[vtrKey]) {
        vehicleKmMap[vtrKey] = { name: vtrKey, km: 0, trips: 0, realTrips: 0 };
      }
      vehicleKmMap[vtrKey].km += tripKm;
      vehicleKmMap[vtrKey].trips += 1;
      if (kmSource === 'ODOMETER' || kmSource === 'LOG') {
        vehicleKmMap[vtrKey].realTrips += 1;
      }

      const dKey = trip.trip_date || 'Sem Data';
      if (!dailyKmMap[dKey]) {
        dailyKmMap[dKey] = {
          date: dKey,
          name: dKey !== 'Sem Data' ? formatDate(dKey) : dKey,
          km: 0,
          trips: 0
        };
      }
      dailyKmMap[dKey].km += tripKm;
      dailyKmMap[dKey].trips += 1;

      return {
        trip,
        lineLabel,
        punctuality: p,
        tripKm,
        kmSource
      };
    });

    const punctualityRate = startedCount > 0 ? ((onTimeCount + earlyCount) / startedCount) * 100 : 0;
    const strictOnTimeRate = startedCount > 0 ? (onTimeCount / startedCount) * 100 : 0;
    const avgLateMinutes = lateCount > 0 ? totalLateMinutes / lateCount : 0;
    const avgDiffMinutes = startedCount > 0 ? totalSignedDiff / startedCount : 0;
    const avgKmPerTrip = tripsWithAnyKm > 0 ? totalKm / tripsWithAnyKm : 0;

    const distributionData = [
      { name: 'No Horário (±5 min)', value: onTimeCount },
      { name: 'Adiantado', value: earlyCount },
      { name: 'Atrasado', value: lateCount },
      { name: 'Aguardando', value: pendingCount }
    ].filter((d) => d.value > 0);

    const linePunctualityData = Object.values(linePunctualityMap)
      .filter((l) => l.started > 0)
      .map((l) => ({
        name: l.name,
        rate: Number(((l.punctual / l.started) * 100).toFixed(1)),
        started: l.started,
        punctual: l.punctual,
        late: l.late
      }))
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 10);

    const vehicleKmData = Object.values(vehicleKmMap)
      .filter((v) => v.km > 0)
      .sort((a, b) => b.km - a.km)
      .slice(0, 10);

    const lineKmData = Object.values(linePunctualityMap)
      .filter((l) => l.km > 0)
      .map((l) => ({ name: l.name, km: Number(l.km.toFixed(1)) }))
      .sort((a, b) => b.km - a.km)
      .slice(0, 10);

    const dailyKmData = Object.values(dailyKmMap)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d, km: Number(d.km.toFixed(1)) }));

    return {
      onTimeCount,
      earlyCount,
      lateCount,
      pendingCount,
      startedCount,
      punctualityRate,
      strictOnTimeRate,
      avgLateMinutes,
      avgDiffMinutes,
      totalKm,
      realOdometerKm,
      estimatedRouteKm,
      tripsWithRealKm,
      tripsWithAnyKm,
      avgKmPerTrip,
      distributionData,
      linePunctualityData,
      vehicleKmData,
      lineKmData,
      dailyKmData,
      rows
    };
  }, [trips, routes, vehicles, dailyLogs]);

  const activeKmData =
    kmDimension === 'vehicle'
      ? analytics.vehicleKmData
      : kmDimension === 'line'
        ? analytics.lineKmData
        : analytics.dailyKmData;

  return (
    <div className="space-y-6 animate-in fade-in">
      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Índice de Pontualidade</span>
            <CheckCircle2 size={18} className="text-emerald-500" />
          </div>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
            {formatFixed(analytics.punctualityRate, 1)}%
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            {analytics.onTimeCount + analytics.earlyCount} de {analytics.startedCount} iniciadas
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">No Horário (±5m)</span>
            <Clock size={18} className="text-blue-500" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {analytics.onTimeCount}
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            {formatFixed(analytics.strictOnTimeRate, 1)}% exato • {analytics.earlyCount} adiant.
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Viagens Atrasadas</span>
            <AlertTriangle size={18} className="text-red-500" />
          </div>
          <p className="text-2xl font-black text-red-600 dark:text-red-400 tabular-nums">
            {analytics.lateCount}
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            Atraso médio: {formatFixed(analytics.avgLateMinutes, 0)} min
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">KM Total Percorrido</span>
            <Navigation size={18} className="text-amber-500" />
          </div>
          <p className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
            {toNum(analytics.totalKm).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            {analytics.tripsWithAnyKm} viagem(ns) contabilizadas
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">KM Real (Odômetro)</span>
            <Gauge size={18} className="text-indigo-500" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {toNum(analytics.realOdometerKm).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            Estimado rota: {toNum(analytics.estimatedRouteKm).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 p-5 rounded-3xl border border-slate-100 dark:border-zinc-800 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Média KM / Viagem</span>
            <TrendingUp size={18} className="text-teal-500" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {formatFixed(analytics.avgKmPerTrip, 1)} km
          </p>
          <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
            {isLoadingLogs ? 'Carregando odômetros...' : `${analytics.tripsWithRealKm} com odômetro real`}
          </span>
        </div>
      </div>

      {/* Punctuality Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-zinc-800">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <PieChartIcon size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase italic text-slate-900 dark:text-white">
                Distribuição de Pontualidade
              </h3>
              <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400">
                Tolerância operacional de ±{ON_TIME_TOLERANCE_MIN} minutos na partida
              </p>
            </div>
          </div>

          {analytics.distributionData.length === 0 ? (
            <div className="py-16 text-center text-xs font-black uppercase text-slate-400">
              Nenhuma viagem para os filtros selecionados.
            </div>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <PieChart>
                  <Pie
                    data={analytics.distributionData}
                    cx="50%"
                    cy="50%"
                    innerRadius={58}
                    outerRadius={95}
                    paddingAngle={3}
                    dataKey="value"
                    nameKey="name"
                  >
                    {analytics.distributionData.map((_, idx) => (
                      <Cell key={`p-cell-${idx}`} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: any) => [`${val} viagem(ns)`, 'Quantidade']}
                    contentStyle={{
                      backgroundColor: 'rgba(24, 24, 27, 0.95)',
                      borderColor: '#3f3f46',
                      borderRadius: '1rem',
                      color: '#fff',
                      fontSize: '11px',
                      fontWeight: 'bold'
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {analytics.distributionData.map((entry, idx) => (
              <div
                key={entry.name}
                className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800/60 border border-slate-100 dark:border-zinc-800 text-[11px]"
              >
                <span className="flex items-center gap-2 font-bold text-slate-700 dark:text-zinc-300 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                  />
                  {entry.name}
                </span>
                <span className="font-black text-slate-900 dark:text-white tabular-nums">{entry.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm space-y-4">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-zinc-800">
            <div className="w-10 h-10 rounded-2xl bg-yellow-400/20 text-yellow-600 dark:text-yellow-400 flex items-center justify-center shrink-0">
              <Activity size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase italic text-slate-900 dark:text-white">
                Índice de Pontualidade por Linha (%)
              </h3>
              <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400">
                Percentual de partidas dentro do horário ou adiantadas por itinerário
              </p>
            </div>
          </div>

          {analytics.linePunctualityData.length === 0 ? (
            <div className="py-16 text-center text-xs font-black uppercase text-slate-400">
              Nenhuma viagem iniciada com horário real registrado ainda.
            </div>
          ) : (
            <div className="h-[310px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart
                  data={analytics.linePunctualityData}
                  margin={{ top: 15, right: 20, left: 0, bottom: 45 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(156,163,175,0.2)" />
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
                    domain={[0, 100]}
                    fontSize={10}
                    fontWeight="bold"
                    tickLine={false}
                    stroke="#9ca3af"
                    tickFormatter={(v) => `${v}%`}
                  />
                  <Tooltip
                    formatter={(val: any) => [`${val}%`, 'Pontualidade']}
                    contentStyle={{
                      backgroundColor: 'rgba(24, 24, 27, 0.95)',
                      borderColor: '#3f3f46',
                      borderRadius: '1rem',
                      color: '#fff',
                      fontSize: '11px',
                      fontWeight: 'bold'
                    }}
                  />
                  <Bar dataKey="rate" radius={[8, 8, 0, 0]}>
                    {analytics.linePunctualityData.map((entry, idx) => (
                      <Cell
                        key={`lp-${idx}`}
                        fill={entry.rate >= 90 ? '#10B981' : entry.rate >= 70 ? '#EAB308' : '#EF4444'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Mileage Consolidated Chart */}
      <div className="bg-white dark:bg-zinc-900 p-6 md:p-8 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-400/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <BarChart3 size={22} />
            </div>
            <div>
              <h3 className="text-base font-black uppercase italic text-slate-900 dark:text-white">
                Quilometragem Percorrida Consolidada
              </h3>
              <p className="text-xs font-bold text-slate-500 dark:text-zinc-400">
                Prioriza leitura real de odômetro (viagem e diário de bordo) e usa distância da rota quando ausente
              </p>
            </div>
          </div>

          <div className="flex items-center bg-slate-100 dark:bg-zinc-800 p-1 rounded-2xl border border-slate-200/60 dark:border-zinc-700/60 text-[10px] font-black uppercase">
            <button
              type="button"
              onClick={() => setKmDimension('vehicle')}
              className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                kmDimension === 'vehicle'
                  ? 'bg-yellow-400 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Bus size={13} />
              <span>Por Veículo</span>
            </button>
            <button
              type="button"
              onClick={() => setKmDimension('line')}
              className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                kmDimension === 'line'
                  ? 'bg-yellow-400 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <RouteIcon size={13} />
              <span>Por Linha</span>
            </button>
            <button
              type="button"
              onClick={() => setKmDimension('daily')}
              className={`px-3 py-2 rounded-xl transition-all flex items-center gap-1.5 ${
                kmDimension === 'daily'
                  ? 'bg-yellow-400 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Clock size={13} />
              <span>Evolução Diária</span>
            </button>
          </div>
        </div>

        {activeKmData.length === 0 ? (
          <div className="py-12 text-center text-xs font-black uppercase text-slate-400">
            Nenhum dado de odômetro ou distância de linha disponível para os filtros atuais.
          </div>
        ) : (
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={activeKmData} margin={{ top: 15, right: 20, left: 10, bottom: 45 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(156,163,175,0.2)" />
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
                  tickFormatter={(v) => `${v} km`}
                />
                <Tooltip
                  formatter={(val: any) => [`${toNum(val).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`, 'Quilometragem']}
                  contentStyle={{
                    backgroundColor: 'rgba(24, 24, 27, 0.95)',
                    borderColor: '#3f3f46',
                    borderRadius: '1rem',
                    color: '#fff',
                    fontSize: '11px',
                    fontWeight: 'bold'
                  }}
                />
                <Bar dataKey="km" radius={[8, 8, 0, 0]}>
                  {activeKmData.map((_, idx) => (
                    <Cell key={`km-${idx}`} fill={KM_PALETTE[idx % KM_PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Consolidated Trip Breakdown Table */}
      <div className="bg-white dark:bg-zinc-950 rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-left text-[10px]">
          <thead className="bg-slate-50 dark:bg-zinc-800 font-black uppercase text-slate-400 dark:text-zinc-500">
            <tr>
              <th className="px-5 py-4">Data</th>
              <th className="px-5 py-4">VTR</th>
              <th className="px-5 py-4">Linha</th>
              <th className="px-5 py-4">Motorista</th>
              <th className="px-5 py-4">Prevista</th>
              <th className="px-5 py-4">Real</th>
              <th className="px-5 py-4">Pontualidade</th>
              <th className="px-5 py-4 text-right">KM Percorrido</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50 dark:divide-zinc-800">
            {analytics.rows.map(({ trip, lineLabel, punctuality, tripKm, kmSource }) => (
              <tr key={trip.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                <td className="px-5 py-3.5 font-bold dark:text-zinc-300 whitespace-nowrap">{formatDate(trip.trip_date)}</td>
                <td className="px-5 py-3.5 font-black dark:text-zinc-200 whitespace-nowrap">#{trip.bus_number || '—'}</td>
                <td className="px-5 py-3.5 font-bold uppercase dark:text-zinc-300">{lineLabel}</td>
                <td className="px-5 py-3.5 font-bold uppercase dark:text-zinc-300">{trip.driver_name || '—'}</td>
                <td className="px-5 py-3.5 font-mono font-bold dark:text-zinc-300">{trip.departure_time || '—'}</td>
                <td className="px-5 py-3.5 font-mono font-bold dark:text-zinc-300">{extractActualTimeLabel(trip.actual_start_time)}</td>
                <td className="px-5 py-3.5 whitespace-nowrap">
                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[9px] font-black uppercase ${punctuality.badgeClass}`}>
                    {punctuality.label}
                    {punctuality.diffMinutes !== null && (
                      <span className="font-mono">
                        ({punctuality.diffMinutes > 0 ? `+${punctuality.diffMinutes}` : punctuality.diffMinutes}m)
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                  {tripKm > 0 ? (
                    <div className="inline-flex flex-col items-end">
                      <span className="font-black text-slate-900 dark:text-white tabular-nums">
                        {formatFixed(tripKm, 1)} km
                      </span>
                      <span className={`text-[8px] font-black uppercase ${kmSource === 'ROUTE' ? 'text-slate-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {kmSource === 'ODOMETER' ? 'Odômetro Viagem' : kmSource === 'LOG' ? 'Diário de Bordo' : 'Estimado Rota'}
                      </span>
                    </div>
                  ) : (
                    <span className="text-slate-400 font-bold">—</span>
                  )}
                </td>
              </tr>
            ))}
            {analytics.rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-6 py-10 text-center text-slate-400 font-black uppercase italic">
                  Nenhuma viagem encontrada para os filtros selecionados
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ReportPerformancePanel;
