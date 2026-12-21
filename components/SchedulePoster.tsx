import React, { useEffect, useMemo, useState } from 'react';
import { BusRoute, Company, SystemSettings, Trip } from '../types';
import { Bus, Mail, Phone, Printer, SlidersHorizontal } from 'lucide-react';
import { AutoFitText } from './AutoFitText';
import { toNum, formatFixed } from '../utils/number';
import {
  computePosterTypographyMetrics,
  discoverPassageGroups,
  getValidRouteSections,
  groupScheduleBlocksIntoRows,
  loadRouteLayoutConfig,
  orderScheduleTimesWithSections,
  resolveScheduleDisplayBlocks,
  ResolvedScheduleBlock,
  resolveTimetableColors,
  TimetableColorsConfig,
} from '../utils/timetableFit';
import { getLegendTimesList, matchesLegendDirection, sortLegendsAlphabetically } from '../utils/legendUtils';

interface SchedulePosterProps {
  route: BusRoute;
  trips: Trip[];
  company?: Company;
  systemSettings?: Partial<SystemSettings> | null;
  onOpenExportModal?: () => void;
}

const SchedulePoster: React.FC<SchedulePosterProps> = ({
  route,
  trips,
  company,
  systemSettings,
  onOpenExportModal,
}) => {
  const [timetableColors, setTimetableColors] = useState<TimetableColorsConfig>(() =>
    resolveTimetableColors(systemSettings?.timetable_colors)
  );

  useEffect(() => {
    setTimetableColors(resolveTimetableColors(systemSettings?.timetable_colors));
  }, [systemSettings?.timetable_colors]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setTimetableColors(resolveTimetableColors(detail?.timetable_colors));
    };
    window.addEventListener('vialivre-system-settings-updated', handler);
    return () => window.removeEventListener('vialivre-system-settings-updated', handler);
  }, []);

  const validSections = useMemo(() => getValidRouteSections(route.sections), [route.sections]);
  const isSimultaneous = Boolean(route.simultaneous_departures);
  const lineCode = useMemo(() => (route.prefixo_linha || route.code || '').trim(), [route.prefixo_linha, route.code]);

  const companyName = useMemo(() => {
    return (
      company?.nome_fantasia ||
      company?.name ||
      route.empresa_autuante ||
      systemSettings?.company_name ||
      'VIA LIVRE TRANSPORTES'
    ).toUpperCase();
  }, [company, route.empresa_autuante, systemSettings?.company_name]);

  const effectiveDate = useMemo(() => {
    return new Date().toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }, []);

  const tariff = useMemo(() => {
    const total = toNum(route.price) + toNum(route.toll) + toNum(route.fees);
    return total > 0 ? formatFixed(total).replace('.', ',') : '0,00';
  }, [route.price, route.toll, route.fees]);

  const contactPhone = company?.contact_phone || (company as any)?.phone || systemSettings?.support_phone || '';
  const contactEmail = company?.contact_email || (company as any)?.email || systemSettings?.support_email || '';

  const observationsText = useMemo(() => {
    if (route.schedule_observations && String(route.schedule_observations).trim()) {
      return String(route.schedule_observations).trim();
    }
    try {
      const saved = localStorage.getItem(`vialivre_timetable_obs_${route.id}`);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    return '';
  }, [route.id, route.schedule_observations]);

  const observationColumns = useMemo(() => {
    try {
      const saved = Number(localStorage.getItem(`vialivre_timetable_obs_cols_${route.id}`));
      if (Number.isFinite(saved) && saved >= 2 && saved <= 12) return Math.round(saved);
    } catch {}
    return 1;
  }, [route.id]);

  const timeColumns = useMemo(() => {
    try {
      const saved = Number(localStorage.getItem(`vialivre_timetable_cols_${route.id}`));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 24) return Math.round(saved);
    } catch {}
    return 0;
  }, [route.id]);

  const legends = useMemo(() => {
    const rawList: any[] = [];
    try {
      const saved = localStorage.getItem(`consimp_route_legends_${route.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) rawList.push(...parsed);
      }
    } catch {}

    // Also pull any legends directly attached to route.schedule entries
    (['weekdays', 'saturday', 'sunday'] as const).forEach(dayKey => {
      const arr = route.schedule?.[dayKey];
      if (!Array.isArray(arr)) return;
      arr.forEach((item: any) => {
        if (!item || typeof item !== 'object') return;
        const sym = String(item.legend_symbol || '').trim();
        const txt = String(item.legend_text || '').trim();
        const time = String(item.time || '').trim();
        if (!sym || !txt || !time) return;
        const dir = String(item.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'volta' : 'ida';
        rawList.push({
          id: `${dayKey}-${dir}-${sym}-${time}`,
          day: dayKey,
          direction: dir,
          times: [time],
          symbol: sym,
          text: txt,
        });
      });
    });

    return sortLegendsAlphabetically(
      rawList
        .filter(l => l && l.symbol && l.text)
        .map((l, idx) => ({
          id: l.id || `leg-${idx}`,
          day: (l.day === 'saturday' || l.day === 'sunday' ? l.day : 'weekdays') as 'weekdays' | 'saturday' | 'sunday',
          direction: (l.direction === 'volta' || l.direction === 'both' ? l.direction : 'ida') as 'ida' | 'volta' | 'both',
          times: Array.isArray(l.times) ? l.times : l.time ? [l.time] : [],
          time: l.time,
          symbol: String(l.symbol),
          text: String(l.text),
        }))
    );
  }, [route.id, route.schedule]);

  const parsedSchedule = useMemo(() => {
    const hasRouteSchedule =
      (Array.isArray(route.schedule?.weekdays) && route.schedule.weekdays.length > 0) ||
      (Array.isArray(route.schedule?.saturday) && route.schedule.saturday.length > 0) ||
      (Array.isArray(route.schedule?.sunday) && route.schedule.sunday.length > 0);

    const buildFromList = (list: any[]) => {
      if (isSimultaneous) {
        const merged = orderScheduleTimesWithSections(list, validSections);
        return { ida: [...merged], volta: [...merged] };
      }
      return {
        ida: orderScheduleTimesWithSections(list, validSections, 'IDA'),
        volta: orderScheduleTimesWithSections(list, validSections, 'VOLTA'),
      };
    };

    if (hasRouteSchedule) {
      const passageGroups = discoverPassageGroups(
        {
          weekdays: route.schedule?.weekdays || [],
          saturday: route.schedule?.saturday || [],
          sunday: route.schedule?.sunday || [],
        },
        validSections,
        route.origin,
        route.destination
      );
      return {
        weekdays: buildFromList(route.schedule?.weekdays || []),
        saturday: buildFromList(route.schedule?.saturday || []),
        sunday: buildFromList(route.schedule?.sunday || []),
        passageGroups,
      };
    }

    // Fallback: derive from trips if route has no structured timetable yet
    const wd: any[] = [];
    const sat: any[] = [];
    const sun: any[] = [];
    trips.forEach(trip => {
      const time = trip.departure_time ? String(trip.departure_time).slice(0, 5) : '';
      if (!time) return;
      const direction = trip.direction || 'IDA';
      const date = new Date(trip.trip_date);
      const day = date.getDay();
      if (day === 0) sun.push({ time, direction });
      else if (day === 6) sat.push({ time, direction });
      else wd.push({ time, direction });
    });

    return {
      weekdays: buildFromList(wd),
      saturday: buildFromList(sat),
      sunday: buildFromList(sun),
      passageGroups: [],
    };
  }, [route.schedule, route.origin, route.destination, trips, isSimultaneous, validSections]);

  const resolvedLayout = useMemo(() => {
    return resolveScheduleDisplayBlocks({
      layoutConfig: loadRouteLayoutConfig(route.id, route.schedule_layout_config),
      routeOrigin: route.origin || 'Origem',
      routeDestination: route.destination || 'Destino',
      includeIda: true,
      includeVolta: true,
      simultaneousDepartures: isSimultaneous,
      passageGroups: parsedSchedule.passageGroups,
    });
  }, [route.id, route.schedule_layout_config, route.origin, route.destination, isSimultaneous, parsedSchedule.passageGroups]);

  const layoutRows = useMemo(() => groupScheduleBlocksIntoRows(resolvedLayout.blocks), [resolvedLayout.blocks]);

  const activeLegendsList = useMemo(() => {
    const map = new Map<string, (typeof legends)[number]>();
    legends.forEach(l => {
      const key = `${l.symbol.trim()}::${l.text.trim().toLowerCase()}`;
      if (!map.has(key)) map.set(key, l);
    });
    return sortLegendsAlphabetically(Array.from(map.values()));
  }, [legends]);

  const posterMetrics = useMemo(() => {
    const lengths = activeLegendsList.map(l => l.text.trim().length);
    return computePosterTypographyMetrics({
      companyName,
      lineCode,
      origin: route.origin || '',
      destination: route.destination || '',
      includeIda: true,
      includeVolta: true,
      simultaneousDepartures: isSimultaneous,
      timeColumns,
      weekdaysIdaCount: parsedSchedule.weekdays.ida.length,
      weekdaysVoltaCount: parsedSchedule.weekdays.volta.length,
      saturdayIdaCount: parsedSchedule.saturday.ida.length,
      saturdayVoltaCount: parsedSchedule.saturday.volta.length,
      sundayIdaCount: parsedSchedule.sunday.ida.length,
      sundayVoltaCount: parsedSchedule.sunday.volta.length,
      legendCount: activeLegendsList.length,
      maxLegendTextLen: lengths.length ? Math.max(...lengths) : 0,
      avgLegendTextLen: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0,
      observationsText,
      observationColumns,
      sectionCount: validSections.length,
      passageBlockCount: parsedSchedule.passageGroups.length,
      tariffText: `Tarifa: R$ ${tariff}`,
      contactPhone,
      contactEmail,
      effectiveDate,
    });
  }, [
    companyName,
    lineCode,
    route.origin,
    route.destination,
    isSimultaneous,
    timeColumns,
    parsedSchedule,
    activeLegendsList,
    observationsText,
    observationColumns,
    validSections.length,
    tariff,
    contactPhone,
    contactEmail,
    effectiveDate,
  ]);

  const daysConfig = [
    { key: 'weekdays' as const, label: 'Segunda a Sexta-feira' },
    { key: 'saturday' as const, label: 'Sábados' },
    { key: 'sunday' as const, label: 'Domingos e Feriados' },
  ];

  const renderTimeBlock = (
    list: string[],
    dayKey?: 'weekdays' | 'saturday' | 'sunday',
    dir?: 'ida' | 'volta',
    emptyLabel = 'Nenhum horário cadastrado',
    isPassage = false
  ) => {
    const baseTimeColor = isPassage
      ? timetableColors.passage_time_text
      : timetableColors.departure_time_text;

    if (list.length === 0) {
      return (
        <span
          className="font-bold uppercase tracking-wider italic py-1 block text-center"
          style={{
            fontSize: `${Math.max(10, Math.min(12, posterMetrics.timeFontPx - 2))}px`,
            color: baseTimeColor,
            opacity: 0.65,
          }}
        >
          {emptyLabel}
        </span>
      );
    }

    const useGrid = timeColumns >= 1;

    const renderItem = (time: string, idx: number) => {
      const leg = dayKey && dir
        ? legends.find(l => {
            if (l.day !== dayKey) return false;
            if (!matchesLegendDirection(l.direction, dir, isSimultaneous)) return false;
            return getLegendTimesList(l).includes(time);
          })
        : undefined;

      return (
        <span
          key={`${time}-${idx}`}
          className="inline-flex items-baseline justify-center font-black font-mono tracking-wider"
          style={{
            fontSize: `${posterMetrics.timeFontPx}px`,
            lineHeight: 1.2,
            color: leg ? timetableColors.legend_time_text : baseTimeColor,
          }}
        >
          <span>{time}</span>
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
    };

    if (useGrid) {
      return (
        <div
          className="grid w-full py-0.5"
          style={{
            gridTemplateColumns: `repeat(${timeColumns}, minmax(0, 1fr))`,
            columnGap: `${posterMetrics.timeGapXPx}px`,
            rowGap: `${posterMetrics.timeGapYPx}px`,
          }}
        >
          {list.map(renderItem)}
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
        {list.map((time, idx) => (
          <React.Fragment key={`${time}-${idx}`}>
            {renderItem(time, idx)}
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
        ))}
      </div>
    );
  };

  return (
    <div className="w-full max-w-[820px] mx-auto my-4 sm:my-6 print:my-0 print:max-w-none">
      {/* Toolbar */}
      <div className="flex flex-wrap justify-between sm:justify-end items-center mb-4 print:hidden gap-2 px-1">
        {onOpenExportModal && (
          <button
            type="button"
            onClick={onOpenExportModal}
            className="flex items-center gap-2 px-4 py-2.5 bg-yellow-400 hover:bg-yellow-500 text-slate-950 border-2 border-slate-900 rounded-xl font-black text-[10px] uppercase tracking-widest shadow-md cursor-pointer transition-colors"
          >
            <SlidersHorizontal size={15} />
            <span>Personalizar / Exportar Grade</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl font-black text-[10px] uppercase tracking-widest shadow-md cursor-pointer transition-colors"
        >
          <Printer size={15} />
          <span>Imprimir (A4)</span>
        </button>
      </div>

      {/* Poster matching TimetableExportModal A4 pattern */}
      <div className="w-full overflow-x-auto pb-2">
        <div
          className="bg-white text-slate-900 w-[794px] min-h-[1123px] mx-auto flex flex-row shadow-2xl print:shadow-none relative select-text"
          style={{
            fontFamily: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            boxSizing: 'border-box',
            borderWidth: '6px',
            borderStyle: 'solid',
            borderColor: timetableColors.outer_border,
          }}
        >
          {/* Main column */}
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
                {company?.logo_url ? (
                  <div className="w-16 h-16 bg-white rounded-2xl p-1.5 flex items-center justify-center shadow-xl border-4 border-white/90 shrink-0 overflow-hidden">
                    <img
                      src={company.logo_url}
                      alt={companyName}
                      className="w-full h-full object-contain"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ) : (
                  <div className="w-16 h-16 bg-white rounded-full flex flex-col items-center justify-center shadow-xl border-4 border-white/90 shrink-0">
                    <Bus size={28} style={{ color: timetableColors.header_bg }} />
                    <span className="text-[9px] font-black uppercase tracking-tighter leading-none mt-0.5 text-slate-900">
                      {companyName.slice(0, 8)}
                    </span>
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <AutoFitText
                    as="h1"
                    minFontSize={posterMetrics.headerTitleMinPx}
                    maxFontSize={posterMetrics.headerTitleMaxPx}
                    maxLines={1}
                    lineHeight={1.1}
                    fitKey={`sp-title-${posterMetrics.headerTitleMaxPx}`}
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
                    fitKey={`sp-comp-${companyName}-${posterMetrics.companyNameMaxPx}`}
                    className="w-full font-black uppercase tracking-wide mt-1 drop-shadow-sm"
                    style={{ color: timetableColors.header_company_text }}
                  >
                    {companyName}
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
                fitKey={`sp-route-${lineCode}-${route.origin}-${route.destination}-${posterMetrics.routeTitleMaxPx}`}
                className="w-full font-black uppercase italic tracking-tight text-slate-900 flex items-center justify-center flex-nowrap whitespace-nowrap gap-x-2"
              >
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
              </AutoFitText>

              {isSimultaneous && (
                <div className="mt-2.5 inline-block mx-auto py-1 px-5 bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-widest rounded-lg border-2 border-slate-900 shadow-sm">
                  ★ Saídas Simultâneas ★
                </div>
              )}
            </div>

            {/* 3. DIAS E BLOCOS (Saídas e Passagens conforme ordem cadastrada) */}
            <div
              className="flex-1 flex flex-col justify-start"
              style={{
                padding: `${posterMetrics.posterSectionPad}px`,
                gap: `${posterMetrics.posterSectionGap}px`,
              }}
            >
              {daysConfig.map(day => {
                const dayTimes = parsedSchedule[day.key];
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
                      {isSimultaneous && (
                        <span className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                          Saídas Simultâneas
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col divide-y-2 divide-black/20">
                      {layoutRows.map((row, rowIdx) => {
                        const isPair = row.length === 2;
                        const renderBlock = (block: ResolvedScheduleBlock) => {
                          const isPassage = block.kind === 'PASSAGEM';
                          const blockTimes = isPassage
                            ? block.passageTimesByDay?.[day.key] || []
                            : block.direction === 'VOLTA'
                              ? dayTimes.volta
                              : dayTimes.ida;

                          const headerBg = isPassage ? timetableColors.passage_header_bg : timetableColors.departure_header_bg;
                          const bodyBg = isPassage ? timetableColors.passage_body_bg : timetableColors.departure_body_bg;

                          return (
                            <div key={block.id} className="flex flex-col min-w-0" style={{ backgroundColor: bodyBg }}>
                              <div
                                className="py-2 px-3 text-center border-b-2 border-black/20 flex flex-col items-center justify-center min-w-0 gap-0.5"
                                style={{ minHeight: `${posterMetrics.columnHeaderMinH}px`, backgroundColor: headerBg }}
                              >
                                {isSimultaneous && block.id === 'saida_ida' ? (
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
                                      fitKey={`sp-blk-${day.key}-${block.id}-${block.label}-${isPair ? 'h' : 'f'}`}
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
                              key={`sp-row-${rowIdx}`}
                              data-a4-block={hasPassagesInDay ? 'schedule-row' : undefined}
                              className="grid grid-cols-2 divide-x-2 divide-black/20"
                            >
                              {row.map(renderBlock)}
                            </div>
                          );
                        }
                        return (
                          <div
                            key={`sp-row-${rowIdx}`}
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

            {/* 3.5 LEGENDAS */}
            {activeLegendsList.length > 0 && (
              <div
                data-a4-block="legend"
                className="bg-slate-100 border-t-4 border-slate-300 px-6 text-slate-900 shadow-inner"
                style={{
                  paddingTop: `${posterMetrics.legendPadY}px`,
                  paddingBottom: `${posterMetrics.legendPadY}px`,
                }}
              >
                <div className="flex items-center gap-2 mb-2 pb-1.5 border-b border-slate-200 min-w-0">
                  <span
                    className="px-2.5 py-0.5 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0"
                    style={{ backgroundColor: timetableColors.day_header_bg, color: timetableColors.footer_title_text }}
                  >
                    LEGENDA
                  </span>
                  <h4
                    className="font-black uppercase tracking-wider text-slate-800 truncate"
                    style={{ fontSize: `${posterMetrics.legendTitlePx}px` }}
                  >
                    Observações de Itinerário / Outras Direções
                  </h4>
                </div>
                <div
                  className="grid gap-x-4 gap-y-2"
                  style={{ gridTemplateColumns: `repeat(${posterMetrics.legendCols}, minmax(0, 1fr))` }}
                >
                  {activeLegendsList.map(item => (
                    <div
                      key={item.id}
                      className="flex items-start gap-2 bg-white rounded-xl border border-slate-200 shadow-xs min-w-0"
                      style={{ padding: `${posterMetrics.legendItemPad}px` }}
                    >
                      <span
                        className="font-mono font-black text-slate-950 bg-yellow-400 px-2 py-0.5 rounded shrink-0 shadow-xs border border-yellow-500"
                        style={{ fontSize: `${posterMetrics.legendSymbolPx}px` }}
                      >
                        {item.symbol}
                      </span>
                      <AutoFitText
                        as="span"
                        minFontSize={9}
                        maxFontSize={posterMetrics.legendTextPx}
                        maxLines={3}
                        lineHeight={1.25}
                        fitKey={`sp-leg-${item.id}-${item.text}`}
                        className="w-full font-black text-slate-900 uppercase block min-w-0 flex-1"
                      >
                        {item.text}
                      </AutoFitText>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3.6 OBSERVAÇÕES */}
            {observationsText.length > 0 && (() => {
              const obsLines = observationsText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
              const useMultiCol = observationColumns > 1;
              return (
                <div
                  data-a4-block="observations"
                  className="bg-amber-50/90 border-t-4 border-amber-400 px-6"
                  style={{
                    paddingTop: `${posterMetrics.obsPadY}px`,
                    paddingBottom: `${posterMetrics.obsPadY}px`,
                  }}
                >
                  <div className="flex items-center gap-2 mb-1.5 pb-1 border-b border-amber-200/80 min-w-0">
                    <span
                      className="px-2.5 py-0.5 font-black text-[11px] uppercase rounded font-mono shadow-xs shrink-0"
                      style={{ backgroundColor: timetableColors.day_header_bg, color: timetableColors.footer_title_text }}
                    >
                      OBS
                    </span>
                    <h4
                      className="font-black uppercase tracking-wider text-slate-800 truncate"
                      style={{ fontSize: `${posterMetrics.obsTitlePx}px` }}
                    >
                      Observações da Grade Horária
                    </h4>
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
                      {observationsText}
                    </p>
                  ) : (
                    <p
                      className="font-bold text-slate-900 whitespace-pre-line break-words leading-snug"
                      style={{ fontSize: `${posterMetrics.obsTextPx}px` }}
                    >
                      {observationsText}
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
                fitKey={`sp-tariff-${tariff}-${posterMetrics.tariffMaxPx}`}
                className="w-full font-black uppercase tracking-wider drop-shadow-sm"
                style={{ color: timetableColors.tariff_text }}
              >
                Tarifa: R$ {tariff}
              </AutoFitText>
            </div>

            {/* 4.5 SEÇÕES */}
            {validSections.length > 0 && (
              <div
                data-a4-block="sections"
                className="bg-[#fff7ed] border-t-2 border-orange-300 px-6"
                style={{
                  paddingTop: `${posterMetrics.sectionPadY}px`,
                  paddingBottom: `${posterMetrics.sectionPadY}px`,
                }}
              >
                <div className="flex items-center gap-2 mb-1.5 pb-1 border-b border-orange-200 min-w-0">
                  <span
                    className="px-2 py-0.5 font-black text-[10px] uppercase rounded font-mono shadow-xs shrink-0"
                    style={{ backgroundColor: timetableColors.day_header_bg, color: timetableColors.footer_title_text }}
                  >
                    SEÇÕES
                  </span>
                  <h4
                    className="font-black uppercase tracking-wider text-orange-950 truncate"
                    style={{ fontSize: `${posterMetrics.sectionTitlePx}px` }}
                  >
                    Tarifas por Seção
                  </h4>
                </div>
                <div className={`grid gap-x-3 gap-y-1.5 ${validSections.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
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
                            {secOrigin} x {secDest}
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

            {/* 5. RODAPÉ SAC */}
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
                  fitKey={`sp-sac-${contactPhone}-${contactEmail}`}
                  className="w-full font-bold text-slate-100 flex flex-wrap items-center justify-center gap-x-8 gap-y-1"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Phone size={13} className="text-yellow-400 shrink-0" />
                    <span className="tracking-wide break-all">{contactPhone || 'Telefone não informado'}</span>
                  </span>
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Mail size={13} className="text-yellow-400 shrink-0" />
                    <span className="tracking-wide break-all">{contactEmail || 'E-mail não informado'}</span>
                  </span>
                </AutoFitText>
              </div>
            </div>
          </div>

          {/* Vertical date strip */}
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
              fitKey={`sp-date-${effectiveDate}`}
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
      </div>
    </div>
  );
};

export default SchedulePoster;
