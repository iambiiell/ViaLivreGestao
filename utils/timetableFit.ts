export interface PosterTypographyMetrics {
  densityLevel: 'sparse' | 'normal' | 'dense' | 'ultra';
  // Header
  headerTitleMinPx: number;
  headerTitleMaxPx: number;
  companyNameMinPx: number;
  companyNameMaxPx: number;
  // Trajectory banner
  routeTitleMinPx: number;
  routeTitleMaxPx: number;
  routeBadgePx: number;
  routeBannerPadY: number;
  // Day section
  posterSectionPad: number;
  posterSectionGap: number;
  dayHeaderPx: number;
  dayHeaderPadY: number;
  // Column headers
  columnHeaderMinPx: number;
  columnHeaderMaxPx: number;
  columnHeaderMinH: number;
  // Times block
  timeBlockPad: number;
  timeFontPx: number;
  timeSupPx: number;
  timeBulletPx: number;
  timeGapXPx: number;
  timeGapYPx: number;
  // Legends
  legendTitlePx: number;
  legendTextPx: number;
  legendSymbolPx: number;
  legendPadY: number;
  legendItemPad: number;
  legendCols: 1 | 2;
  // Observations
  obsTitlePx: number;
  obsTextPx: number;
  obsPadY: number;
  // Tariff & SAC footer
  tariffMinPx: number;
  tariffMaxPx: number;
  tariffPadY: number;
  sectionTextPx: number;
  sectionTitlePx: number;
  sectionPadY: number;
  sacTitlePx: number;
  sacContactMinPx: number;
  sacContactMaxPx: number;
  sacPadY: number;
  // Side date strip
  dateStripMinPx: number;
  dateStripMaxPx: number;
  dateStripLetterSpacing: string;
}

export interface PosterMetricsInput {
  companyName: string;
  lineCode?: string;
  origin: string;
  destination: string;
  includeIda?: boolean;
  includeVolta?: boolean;
  simultaneousDepartures?: boolean;
  timeColumns?: number;
  weekdaysIdaCount: number;
  weekdaysVoltaCount: number;
  saturdayIdaCount: number;
  saturdayVoltaCount: number;
  sundayIdaCount: number;
  sundayVoltaCount: number;
  legendCount: number;
  maxLegendTextLen?: number;
  avgLegendTextLen?: number;
  observationsText?: string;
  observationColumns?: number;
  sectionCount?: number;
  passageBlockCount?: number;
  tariffText?: string;
  contactPhone?: string;
  contactEmail?: string;
  effectiveDate?: string;
}

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

export function computePosterTypographyMetrics(input: PosterMetricsInput): PosterTypographyMetrics {
  const {
    companyName = '',
    lineCode = '',
    origin = '',
    destination = '',
    includeIda = true,
    includeVolta = true,
    simultaneousDepartures = false,
    timeColumns = 0,
    weekdaysIdaCount,
    weekdaysVoltaCount,
    saturdayIdaCount,
    saturdayVoltaCount,
    sundayIdaCount,
    sundayVoltaCount,
    legendCount,
    maxLegendTextLen = 0,
    avgLegendTextLen = 0,
    observationsText = '',
    observationColumns = 0,
    sectionCount = 0,
    passageBlockCount = 0,
    tariffText = '',
    contactPhone = '',
    contactEmail = '',
    effectiveDate = '',
  } = input;

  // Estimate vertical load across all 3 day cards
  const twoCols = !simultaneousDepartures && includeIda && includeVolta;
  const perRowCapacity = timeColumns > 0 ? timeColumns : (twoCols ? 5 : 10);

  const rowEstimate = (ida: number, volta: number) => {
    if (simultaneousDepartures) {
      return Math.max(1, Math.ceil(ida / perRowCapacity));
    }
    if (twoCols) {
      return Math.max(1, Math.ceil(Math.max(ida, volta) / perRowCapacity));
    }
    const activeCount = includeIda ? ida : volta;
    return Math.max(1, Math.ceil(activeCount / perRowCapacity));
  };

  const totalTimeItems =
    (includeIda ? weekdaysIdaCount + saturdayIdaCount + sundayIdaCount : 0) +
    (includeVolta && !simultaneousDepartures ? weekdaysVoltaCount + saturdayVoltaCount + sundayVoltaCount : 0);

  const estimatedRows =
    rowEstimate(weekdaysIdaCount, weekdaysVoltaCount) +
    rowEstimate(saturdayIdaCount, saturdayVoltaCount) +
    rowEstimate(sundayIdaCount, sundayVoltaCount);

  const cleanObs = (observationsText || '').trim();
  const effectiveObsCols = observationColumns && observationColumns > 1 ? observationColumns : 1;
  const obsCharsPerLine = Math.max(20, Math.floor(72 / effectiveObsCols));
  const rawObsLines = cleanObs
    ? cleanObs.split(/\r?\n/).reduce((acc, line) => acc + Math.max(1, Math.ceil(line.trim().length / obsCharsPerLine)), 0)
    : 0;
  const obsLines = effectiveObsCols > 1 ? Math.ceil(rawObsLines / effectiveObsCols) : rawObsLines;
  const obsWeight = obsLines > 0 ? Math.min(8, obsLines * 0.9 + 1) : 0;

  const legendWeight = legendCount > 0 ? Math.ceil(legendCount / 2) * (maxLegendTextLen > 55 ? 2 : 1.2) : 0;
  const sectionWeight = sectionCount > 0 ? Math.ceil(sectionCount / 2) * 0.9 + 0.8 : 0;
  const passageWeight = passageBlockCount > 0 ? passageBlockCount * 1.4 : 0;
  const loadScore = estimatedRows + legendWeight + obsWeight + sectionWeight + passageWeight;

  let densityLevel: PosterTypographyMetrics['densityLevel'] = 'normal';
  if (loadScore <= 8 && totalTimeItems <= 24 && legendCount <= 2 && obsLines <= 2 && sectionCount <= 1) {
    densityLevel = 'sparse';
  } else if (loadScore >= 24 || totalTimeItems >= 95 || legendCount >= 8) {
    densityLevel = 'ultra';
  } else if (loadScore >= 14 || totalTimeItems >= 54 || legendCount >= 5) {
    densityLevel = 'dense';
  }

  // Time typography scales UP when sparse, DOWN when dense
  let timeFontPx = 15.5;
  let timeGapXPx = 12;
  let timeGapYPx = 6;
  let timeBlockPad = 14;
  let posterSectionPad = 20;
  let posterSectionGap = 14;
  let dayHeaderPx = 15;
  let dayHeaderPadY = 9;
  let routeBannerPadY = 16;
  let tariffPadY = 12;
  let sacPadY = 14;

  if (densityLevel === 'sparse') {
    timeFontPx = totalTimeItems <= 12 ? 18 : 16.5;
    timeGapXPx = 16;
    timeGapYPx = 10;
    timeBlockPad = 18;
    posterSectionPad = 24;
    posterSectionGap = 18;
    dayHeaderPx = 16;
    dayHeaderPadY = 10;
    routeBannerPadY = 18;
    tariffPadY = 14;
    sacPadY = 16;
  } else if (densityLevel === 'dense') {
    timeFontPx = 13;
    timeGapXPx = 10;
    timeGapYPx = 4;
    timeBlockPad = 10;
    posterSectionPad = 14;
    posterSectionGap = 10;
    dayHeaderPx = 13.5;
    dayHeaderPadY = 7;
    routeBannerPadY = 12;
    tariffPadY = 10;
    sacPadY = 12;
  } else if (densityLevel === 'ultra') {
    timeFontPx = totalTimeItems >= 140 ? 10.5 : 11.5;
    timeGapXPx = 8;
    timeGapYPx = 3;
    timeBlockPad = 8;
    posterSectionPad = 10;
    posterSectionGap = 8;
    dayHeaderPx = 12.5;
    dayHeaderPadY = 6;
    routeBannerPadY = 10;
    tariffPadY = 8;
    sacPadY = 10;
  }

  if (timeColumns > 0) {
    const colScale = twoCols
      ? timeColumns >= 8
        ? 0.65
        : timeColumns >= 6
          ? 0.72
          : timeColumns === 5
            ? 0.85
            : timeColumns === 4
              ? 0.94
              : 1.0
      : timeColumns >= 12
        ? 0.68
        : timeColumns >= 10
          ? 0.75
          : timeColumns >= 8
            ? 0.82
            : 1.0;
    timeFontPx = clamp(Number((timeFontPx * colScale).toFixed(1)), 8.5, 18);
    timeGapXPx = clamp(Math.round(timeGapXPx * (timeColumns >= 5 ? 0.65 : 0.85)), 3, 16);
  }

  const timeSupPx = clamp(Math.round(timeFontPx * 0.72), 8.5, 13);
  const timeBulletPx = clamp(Math.round(timeFontPx * 0.75), 9, 13);

  // Header & company sizing
  const companyLen = companyName.trim().length;
  const companyNameMaxPx =
    companyLen <= 18 ? 17 : companyLen <= 32 ? 15 : companyLen <= 48 ? 13 : 11.5;
  const companyNameMinPx = 10;

  const headerTitleMaxPx = densityLevel === 'ultra' ? 20 : 23;
  const headerTitleMinPx = 16;

  // Trajectory title sizing (adapts cleanly to short/long route names)
  const routeTotalLen = `${lineCode} ${origin} ${destination}`.trim().length;
  const routeDensityPenalty = densityLevel === 'ultra' ? 4 : densityLevel === 'dense' ? 2 : 0;
  const routeTitleBaseMax =
    routeTotalLen <= 22
      ? 26
      : routeTotalLen <= 34
      ? 23
      : routeTotalLen <= 48
      ? 20
      : routeTotalLen <= 66
      ? 17
      : 14.5;
  const routeTitleMaxPx = clamp(routeTitleBaseMax - routeDensityPenalty, 13, 26);
  const routeTitleMinPx = 7.5;
  const routeBadgePx = clamp(Math.round(routeTitleMaxPx * 0.74), 12, 19);

  // Column direction headers (Saída: ...)
  const maxEndpointLen = Math.max(origin.trim().length, destination.trim().length);
  const columnHeaderMaxPx = twoCols
    ? maxEndpointLen <= 14
      ? 14
      : maxEndpointLen <= 24
      ? 12.5
      : 11.5
    : maxEndpointLen <= 22
    ? 15.5
    : 13.5;
  const columnHeaderMinPx = 7.5;
  const columnHeaderMinH = densityLevel === 'ultra' ? 32 : densityLevel === 'dense' ? 36 : 40;

  // Legends sizing
  const legendPressure = legendCount * 10 + avgLegendTextLen * 0.45 + maxLegendTextLen * 0.25;
  const legendTextPx =
    legendPressure > 110 || densityLevel === 'ultra'
      ? 10
      : legendPressure > 75 || densityLevel === 'dense'
      ? 11
      : legendCount <= 2 && maxLegendTextLen <= 45
      ? 13
      : 12;
  const legendSymbolPx = clamp(legendTextPx, 9.5, 12.5);
  const legendTitlePx = clamp(legendTextPx + 0.5, 10.5, 13.5);
  const legendPadY = densityLevel === 'ultra' ? 8 : densityLevel === 'dense' ? 10 : 12;
  const legendItemPad = densityLevel === 'ultra' ? 6 : densityLevel === 'dense' ? 8 : 10;
  const legendCols: 1 | 2 = legendCount === 1 && maxLegendTextLen > 48 ? 1 : 2;

  // Observations sizing
  let obsTextPx =
    densityLevel === 'ultra' || obsLines >= 6
      ? 10
      : densityLevel === 'dense' || obsLines >= 4
      ? 11
      : 12;
  if (effectiveObsCols >= 4) {
    obsTextPx = clamp(obsTextPx - 1.5, 9, 10.5);
  } else if (effectiveObsCols === 3) {
    obsTextPx = clamp(obsTextPx - 1, 9.5, 11);
  } else if (effectiveObsCols === 2) {
    obsTextPx = clamp(obsTextPx - 0.5, 9.5, 11.5);
  }
  const obsTitlePx = clamp(obsTextPx + 0.5, 10.5, 13.5);
  const obsPadY = densityLevel === 'ultra' ? 8 : densityLevel === 'dense' ? 10 : 12;

  // Tariff, Sections & SAC
  const tariffMaxPx = tariffText.length > 18 ? 18 : densityLevel === 'ultra' ? 19 : 22;
  const tariffMinPx = 14;
  const sectionTextPx = densityLevel === 'ultra' || sectionCount >= 7 ? 9.5 : densityLevel === 'dense' || sectionCount >= 5 ? 10.5 : 11.5;
  const sectionTitlePx = clamp(sectionTextPx + 0.5, 10, 12.5);
  const sectionPadY = densityLevel === 'ultra' ? 6 : densityLevel === 'dense' ? 8 : 10;
  const contactsLen = contactPhone.trim().length + contactEmail.trim().length;
  const sacContactMaxPx = contactsLen > 68 ? 11.5 : contactsLen > 48 ? 12.5 : 13.5;
  const sacContactMinPx = 9.5;
  const sacTitlePx = densityLevel === 'ultra' ? 11 : 12.5;

  // Vertical side date bar (ATUALIZADO EM ...)
  const stripFullTextLen = `ATUALIZADO EM ${effectiveDate}`.trim().length;
  const dateStripMaxPx = stripFullTextLen > 34 ? 10.5 : stripFullTextLen > 26 ? 12 : 13;
  const dateStripMinPx = 8.5;
  const dateStripLetterSpacing = stripFullTextLen > 32 ? '0.16em' : stripFullTextLen > 24 ? '0.22em' : '0.28em';

  return {
    densityLevel,
    headerTitleMinPx,
    headerTitleMaxPx,
    companyNameMinPx,
    companyNameMaxPx,
    routeTitleMinPx,
    routeTitleMaxPx,
    routeBadgePx,
    routeBannerPadY,
    posterSectionPad,
    posterSectionGap,
    dayHeaderPx,
    dayHeaderPadY,
    columnHeaderMinPx,
    columnHeaderMaxPx,
    columnHeaderMinH,
    timeBlockPad,
    timeFontPx,
    timeSupPx,
    timeBulletPx,
    timeGapXPx,
    timeGapYPx,
    legendTitlePx,
    legendTextPx,
    legendSymbolPx,
    legendPadY,
    legendItemPad,
    legendCols,
    obsTitlePx,
    obsTextPx,
    obsPadY,
    tariffMinPx,
    tariffMaxPx,
    tariffPadY,
    sectionTextPx,
    sectionTitlePx,
    sectionPadY,
    sacTitlePx,
    sacContactMinPx,
    sacContactMaxPx,
    sacPadY,
    dateStripMinPx,
    dateStripMaxPx,
    dateStripLetterSpacing,
  };
}

export interface ScheduleEntryLike {
  time?: string;
  direction?: string;
  entry_type?: 'SAIDA' | 'PASSAGEM' | string;
  section_name?: string;
  passage_point?: 'ORIGIN' | 'DESTINATION' | string;
  point_name?: string;
  origin?: string;
  destination?: string;
  legend_symbol?: string;
  legend_text?: string;
}

export interface RouteSectionLike {
  name?: string;
  origin?: string;
  destination?: string;
  price?: number | string;
}

export function getValidRouteSections<T extends RouteSectionLike>(sections?: T[] | null): T[] {
  if (!Array.isArray(sections)) return [];
  return sections.filter(
    (s) => s && !(s as any).__route_meta__ && (s.name?.trim() || s.origin?.trim() || s.destination?.trim())
  );
}

const normalizeSectionKey = (val?: string | null) =>
  String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Ordena horários colocando primeiro os da rota integral (cronológicos)
 * e, ao final, os horários de cada seção na ordem exata cadastrada no sistema.
 */
export function orderScheduleTimesWithSections(
  items: Array<string | ScheduleEntryLike> | undefined | null,
  sections: RouteSectionLike[] | undefined | null,
  directionFilter?: 'IDA' | 'VOLTA'
): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const validSections = getValidRouteSections(sections);
  const sectionOrderMap = new Map<string, number>();
  validSections.forEach((sec, idx) => {
    const key = normalizeSectionKey(sec.name);
    if (key && !sectionOrderMap.has(key)) {
      sectionOrderMap.set(key, idx);
    }
  });

  const integralTimes: string[] = [];
  const sectionBuckets = new Map<number, string[]>();
  const unknownSectionOrder: string[] = [];
  const unknownSectionBuckets = new Map<string, string[]>();

  items.forEach((entry) => {
    if (!entry) return;
    if (isPassageEntry(entry)) return;
    const rawTime = typeof entry === 'string' ? entry : entry.time;
    const time = String(rawTime || '').trim();
    if (!time) return;

    const dir =
      typeof entry === 'object' && entry.direction
        ? String(entry.direction).toUpperCase() === 'VOLTA'
          ? 'VOLTA'
          : 'IDA'
        : 'IDA';

    if (directionFilter && dir !== directionFilter) return;

    const secName = typeof entry === 'object' ? entry.section_name : undefined;
    const secKey = normalizeSectionKey(secName);

    if (!secKey) {
      integralTimes.push(time);
      return;
    }

    const registeredIdx = sectionOrderMap.get(secKey);
    if (registeredIdx !== undefined) {
      const bucket = sectionBuckets.get(registeredIdx) || [];
      bucket.push(time);
      sectionBuckets.set(registeredIdx, bucket);
    } else {
      if (!unknownSectionBuckets.has(secKey)) {
        unknownSectionOrder.push(secKey);
        unknownSectionBuckets.set(secKey, []);
      }
      unknownSectionBuckets.get(secKey)!.push(time);
    }
  });

  const sortChronologically = (arr: string[]) =>
    Array.from(new Set(arr)).sort((a, b) => a.localeCompare(b));

  const ordered: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (list: string[]) => {
    sortChronologically(list).forEach((t) => {
      if (!seen.has(t)) {
        seen.add(t);
        ordered.push(t);
      }
    });
  };

  // 1. Horários da rota integral
  pushUnique(integralTimes);

  // 2. Horários das seções na ordem cadastrada
  for (let i = 0; i < validSections.length; i++) {
    const bucket = sectionBuckets.get(i);
    if (bucket && bucket.length > 0) {
      pushUnique(bucket);
    }
  }

  // 3. Eventuais seções legadas não presentes em route.sections
  unknownSectionOrder.forEach((key) => {
    const bucket = unknownSectionBuckets.get(key);
    if (bucket && bucket.length > 0) {
      pushUnique(bucket);
    }
  });

  return ordered;
}

export function isPassageEntry(entry: any): boolean {
  return Boolean(entry && typeof entry === 'object' && String(entry.entry_type || '').toUpperCase() === 'PASSAGEM');
}

export function makePassageBlockId(
  sectionName?: string,
  passagePoint?: 'ORIGIN' | 'DESTINATION' | string,
  direction?: 'IDA' | 'VOLTA' | string
): string {
  const sec = String(sectionName || '').trim();
  const pt = String(passagePoint || 'ORIGIN').toUpperCase() === 'DESTINATION' ? 'DESTINATION' : 'ORIGIN';
  const dir = String(direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA';
  return `passagem::${sec || '__route__'}::${pt}::${dir}`;
}

export function resolvePassagePointName(params: {
  sectionName?: string;
  passagePoint?: 'ORIGIN' | 'DESTINATION' | string;
  pointName?: string;
  sections?: RouteSectionLike[] | null;
  routeOrigin?: string;
  routeDestination?: string;
}): string {
  const explicit = String(params.pointName || '').trim();
  if (explicit) return explicit;
  const pt = String(params.passagePoint || 'ORIGIN').toUpperCase() === 'DESTINATION' ? 'DESTINATION' : 'ORIGIN';
  const secName = String(params.sectionName || '').trim();
  const matchedSec = secName
    ? getValidRouteSections(params.sections).find((s) => String(s.name || '').trim() === secName)
    : undefined;
  if (matchedSec) {
    const val = pt === 'DESTINATION' ? matchedSec.destination : matchedSec.origin;
    if (val && String(val).trim()) return String(val).trim();
  }
  const fallback = pt === 'DESTINATION' ? params.routeDestination : params.routeOrigin;
  return String(fallback || (pt === 'DESTINATION' ? 'Destino' : 'Origem')).trim();
}

export interface DiscoveredPassageGroup {
  id: string;
  section_name: string;
  passage_point: 'ORIGIN' | 'DESTINATION';
  direction: 'IDA' | 'VOLTA';
  point_name: string;
  timesByDay: {
    weekdays: string[];
    saturday: string[];
    sunday: string[];
  };
}

export function discoverPassageGroups(
  schedule: {
    weekdays?: Array<string | ScheduleEntryLike>;
    saturday?: Array<string | ScheduleEntryLike>;
    sunday?: Array<string | ScheduleEntryLike>;
  } | undefined | null,
  sections?: RouteSectionLike[] | null,
  routeOrigin?: string,
  routeDestination?: string
): DiscoveredPassageGroup[] {
  const validSections = getValidRouteSections(sections);
  const sectionOrder = new Map<string, number>();
  validSections.forEach((s, idx) => {
    const name = String(s.name || '').trim();
    if (name && !sectionOrder.has(name)) sectionOrder.set(name, idx);
  });

  const groupMap = new Map<string, DiscoveredPassageGroup>();

  (['weekdays', 'saturday', 'sunday'] as const).forEach((dayKey) => {
    const list = schedule?.[dayKey];
    if (!Array.isArray(list)) return;
    list.forEach((raw) => {
      if (!isPassageEntry(raw)) return;
      const entry = raw as ScheduleEntryLike;
      const time = String(entry.time || '').trim();
      if (!time) return;
      const secName = String(entry.section_name || '').trim();
      const pt: 'ORIGIN' | 'DESTINATION' =
        String(entry.passage_point || 'ORIGIN').toUpperCase() === 'DESTINATION' ? 'DESTINATION' : 'ORIGIN';
      const dir: 'IDA' | 'VOLTA' =
        String(entry.direction || 'IDA').toUpperCase() === 'VOLTA' ? 'VOLTA' : 'IDA';
      const id = makePassageBlockId(secName, pt, dir);
      const resolvedLabel = resolvePassagePointName({
        sectionName: secName,
        passagePoint: pt,
        pointName: entry.point_name,
        sections: validSections,
        routeOrigin,
        routeDestination,
      });

      let grp = groupMap.get(id);
      if (!grp) {
        grp = {
          id,
          section_name: secName,
          passage_point: pt,
          direction: dir,
          point_name: resolvedLabel,
          timesByDay: { weekdays: [], saturday: [], sunday: [] },
        };
        groupMap.set(id, grp);
      } else if (!grp.point_name && resolvedLabel) {
        grp.point_name = resolvedLabel;
      }
      if (!grp.timesByDay[dayKey].includes(time)) {
        grp.timesByDay[dayKey].push(time);
      }
    });
  });

  const groups = Array.from(groupMap.values());
  groups.forEach((g) => {
    g.timesByDay.weekdays.sort((a, b) => a.localeCompare(b));
    g.timesByDay.saturday.sort((a, b) => a.localeCompare(b));
    g.timesByDay.sunday.sort((a, b) => a.localeCompare(b));
  });

  groups.sort((a, b) => {
    const idxA = sectionOrder.has(a.section_name) ? sectionOrder.get(a.section_name)! : 9999;
    const idxB = sectionOrder.has(b.section_name) ? sectionOrder.get(b.section_name)! : 9999;
    if (idxA !== idxB) return idxA - idxB;
    if (a.direction !== b.direction) return a.direction === 'IDA' ? -1 : 1;
    if (a.passage_point !== b.passage_point) return a.passage_point === 'ORIGIN' ? -1 : 1;
    return a.point_name.localeCompare(b.point_name);
  });

  return groups;
}

export interface ScheduleLayoutBlockLike {
  id: string;
  kind: 'SAIDA' | 'PASSAGEM';
  direction?: 'IDA' | 'VOLTA';
  section_name?: string;
  passage_point?: 'ORIGIN' | 'DESTINATION';
  label?: string;
  layout_width: 'HALF' | 'FULL';
}

export interface ScheduleLayoutConfigLike {
  layout_mode: 'SIDE_BY_SIDE' | 'STACKED' | 'CUSTOM';
  blocks: ScheduleLayoutBlockLike[];
}

export interface ResolvedScheduleBlock {
  id: string;
  kind: 'SAIDA' | 'PASSAGEM';
  direction?: 'IDA' | 'VOLTA';
  section_name?: string;
  passage_point?: 'ORIGIN' | 'DESTINATION';
  label: string;
  sublabel?: string;
  layout_width: 'HALF' | 'FULL';
  effective_width: 'HALF' | 'FULL';
  passageTimesByDay?: {
    weekdays: string[];
    saturday: string[];
    sunday: string[];
  };
}

export function resolveScheduleDisplayBlocks(params: {
  layoutConfig?: ScheduleLayoutConfigLike | null;
  routeOrigin?: string;
  routeDestination?: string;
  includeIda?: boolean;
  includeVolta?: boolean;
  simultaneousDepartures?: boolean;
  passageGroups: DiscoveredPassageGroup[];
}): {
  layoutMode: 'SIDE_BY_SIDE' | 'STACKED' | 'CUSTOM';
  blocks: ResolvedScheduleBlock[];
} {
  const {
    layoutConfig,
    routeOrigin = 'Origem',
    routeDestination = 'Destino',
    includeIda = true,
    includeVolta = true,
    simultaneousDepartures = false,
    passageGroups,
  } = params;

  const layoutMode: 'SIDE_BY_SIDE' | 'STACKED' | 'CUSTOM' =
    layoutConfig?.layout_mode === 'STACKED' || layoutConfig?.layout_mode === 'CUSTOM'
      ? layoutConfig.layout_mode
      : 'SIDE_BY_SIDE';

  const savedById = new Map<string, ScheduleLayoutBlockLike>();
  const savedOrder: string[] = [];
  if (Array.isArray(layoutConfig?.blocks)) {
    layoutConfig.blocks.forEach((b) => {
      if (b && b.id && !savedById.has(b.id)) {
        savedById.set(b.id, b);
        savedOrder.push(b.id);
      }
    });
  }

  const availableMap = new Map<string, Omit<ResolvedScheduleBlock, 'effective_width'>>();
  const defaultOrder: string[] = [];

  if (simultaneousDepartures) {
    availableMap.set('saida_ida', {
      id: 'saida_ida',
      kind: 'SAIDA',
      direction: 'IDA',
      label: 'Saídas Simultâneas',
      layout_width: savedById.get('saida_ida')?.layout_width === 'HALF' ? 'HALF' : 'FULL',
    });
    defaultOrder.push('saida_ida');
  } else {
    if (includeIda) {
      availableMap.set('saida_ida', {
        id: 'saida_ida',
        kind: 'SAIDA',
        direction: 'IDA',
        label: `Saída: ${routeOrigin}`,
        layout_width: savedById.get('saida_ida')?.layout_width === 'FULL' ? 'FULL' : 'HALF',
      });
      defaultOrder.push('saida_ida');
    }
    if (includeVolta) {
      availableMap.set('saida_volta', {
        id: 'saida_volta',
        kind: 'SAIDA',
        direction: 'VOLTA',
        label: `Saída: ${routeDestination}`,
        layout_width: savedById.get('saida_volta')?.layout_width === 'FULL' ? 'FULL' : 'HALF',
      });
      defaultOrder.push('saida_volta');
    }
  }

  passageGroups.forEach((pg) => {
    const saved = savedById.get(pg.id);
    // Strip any accidental "(IDA)" / "(VOLTA)" suffix on export labels so exports never display IDA/VOLTA text
    const cleanSavedLabel = saved?.label
      ? saved.label.replace(/\s*\((?:IDA|VOLTA)\)\s*$/i, '').trim()
      : '';
    const pointTag = pg.passage_point === 'DESTINATION' ? 'Destino' : 'Origem';
    const sublabel = pg.section_name ? `Seção: ${pg.section_name} (${pointTag})` : undefined;
    availableMap.set(pg.id, {
      id: pg.id,
      kind: 'PASSAGEM',
      direction: pg.direction,
      section_name: pg.section_name,
      passage_point: pg.passage_point,
      label: (cleanSavedLabel || `Passagem: ${pg.point_name}`).trim(),
      sublabel,
      layout_width: saved?.layout_width === 'FULL' ? 'FULL' : 'HALF',
      passageTimesByDay: pg.timesByDay,
    });
    defaultOrder.push(pg.id);
  });

  const finalOrder: string[] = [];
  const used = new Set<string>();
  savedOrder.forEach((id) => {
    if (availableMap.has(id) && !used.has(id)) {
      used.add(id);
      finalOrder.push(id);
    }
  });
  defaultOrder.forEach((id) => {
    if (availableMap.has(id) && !used.has(id)) {
      used.add(id);
      finalOrder.push(id);
    }
  });

  const blocks: ResolvedScheduleBlock[] = finalOrder.map((id) => {
    const item = availableMap.get(id)!;
    let effective_width: 'HALF' | 'FULL' = item.layout_width;
    if (layoutMode === 'STACKED') {
      effective_width = 'FULL';
    } else if (layoutMode === 'SIDE_BY_SIDE') {
      effective_width = simultaneousDepartures && item.id === 'saida_ida' ? 'FULL' : 'HALF';
    }
    return { ...item, effective_width };
  });

  // If only 1 block total, expand it full width so there's never an awkward empty half column
  if (blocks.length === 1) {
    blocks[0].effective_width = 'FULL';
  }

  return { layoutMode, blocks };
}

/**
 * Groups consecutive HALF-width blocks into pairs (side by side) and keeps FULL-width blocks alone.
 */
export function groupScheduleBlocksIntoRows(blocks: ResolvedScheduleBlock[]): ResolvedScheduleBlock[][] {
  const rows: ResolvedScheduleBlock[][] = [];
  let i = 0;
  while (i < blocks.length) {
    const curr = blocks[i];
    if (curr.effective_width === 'FULL') {
      rows.push([curr]);
      i += 1;
    } else {
      const next = blocks[i + 1];
      if (next && next.effective_width === 'HALF') {
        rows.push([curr, next]);
        i += 2;
      } else {
        rows.push([curr]);
        i += 1;
      }
    }
  }
  return rows;
}

export function loadRouteLayoutConfig(routeId?: string, routeConfig?: ScheduleLayoutConfigLike | null): ScheduleLayoutConfigLike | undefined {
  if (routeConfig && typeof routeConfig === 'object' && Array.isArray(routeConfig.blocks)) {
    return routeConfig;
  }
  if (!routeId) return undefined;
  try {
    const raw = localStorage.getItem(`vialivre_schedule_layout_${routeId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.blocks)) {
        return parsed;
      }
    }
  } catch {}
  return undefined;
}

export function saveRouteLayoutConfigLocal(routeId: string | undefined, config: ScheduleLayoutConfigLike) {
  if (!routeId) return;
  try {
    localStorage.setItem(`vialivre_schedule_layout_${routeId}`, JSON.stringify(config));
  } catch {}
}


export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const A4_POSTER_WIDTH_PX = 794;
export const A4_POSTER_HEIGHT_PX = Math.round(A4_POSTER_WIDTH_PX * (A4_HEIGHT_MM / A4_WIDTH_MM)); // 1123px

export interface A4PageSlice {
  startY: number;
  endY: number;
}

/**
 * Calcula quebras de página A4 entre blocos atômicos ([data-a4-block])
 * garantindo que nenhum quadro de horários seja cortado ao meio.
 */
export function computeA4PageSlices(posterEl: HTMLElement): {
  posterWidthPx: number;
  posterHeightPx: number;
  pageHeightPx: number;
  slices: A4PageSlice[];
} {
  const posterWidthPx = posterEl.offsetWidth || A4_POSTER_WIDTH_PX;
  const posterHeightPx = posterEl.offsetHeight || A4_POSTER_HEIGHT_PX;
  const pageHeightPx = posterWidthPx * (A4_HEIGHT_MM / A4_WIDTH_MM);

  if (posterHeightPx <= pageHeightPx + 3) {
    return {
      posterWidthPx,
      posterHeightPx,
      pageHeightPx,
      slices: [{ startY: 0, endY: posterHeightPx }],
    };
  }

  const posterRect = posterEl.getBoundingClientRect();
  const rectScaleY = posterHeightPx > 0 && posterRect.height > 0 ? posterRect.height / posterHeightPx : 1;

  const blockEls = Array.from(posterEl.querySelectorAll<HTMLElement>('[data-a4-block]'));
  const blocks = blockEls
    .map((el) => {
      const r = el.getBoundingClientRect();
      return {
        kind: el.getAttribute('data-a4-block') || '',
        top: Math.max(0, (r.top - posterRect.top) / rectScaleY),
        bottom: Math.min(posterHeightPx, (r.bottom - posterRect.top) / rectScaleY),
      };
    })
    .filter((b) => b.bottom - b.top > 2)
    .sort((a, b) => a.top - b.top);

  if (blocks.length === 0) {
    return {
      posterWidthPx,
      posterHeightPx,
      pageHeightPx,
      slices: [{ startY: 0, endY: posterHeightPx }],
    };
  }

  const slices: A4PageSlice[] = [];
  let pageStartY = 0;
  let currentEndY = 0;
  let hasContent = false;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!hasContent) {
      currentEndY = block.bottom;
      hasContent = true;
      continue;
    }

    // Não deixar um cabeçalho de dia (day-header) órfão no fim da página sem sua 1ª linha de horários
    const nextBlock = blocks[i + 1];
    const effectiveBottom =
      block.kind === 'day-header' && nextBlock && nextBlock.kind === 'schedule-row'
        ? nextBlock.bottom
        : block.bottom;

    if (effectiveBottom - pageStartY <= pageHeightPx) {
      currentEndY = Math.max(currentEndY, block.bottom);
    } else {
      const splitY = Math.max(currentEndY, Math.round((currentEndY + block.top) / 2));
      slices.push({ startY: pageStartY, endY: splitY });
      pageStartY = splitY;
      currentEndY = block.bottom;
      hasContent = true;
    }
  }

  if (hasContent && pageStartY < posterHeightPx) {
    slices.push({ startY: pageStartY, endY: posterHeightPx });
  }

  return {
    posterWidthPx,
    posterHeightPx,
    pageHeightPx,
    slices: slices.length > 0 ? slices : [{ startY: 0, endY: posterHeightPx }],
  };
}

export async function sliceDataUrlToA4Pages(
  dataUrl: string,
  posterEl: HTMLElement
): Promise<Array<{ dataUrl: string; widthPx: number; heightPx: number; isSinglePage: boolean }>> {
  const { posterHeightPx, slices } = computeA4PageSlices(posterEl);

  if (slices.length === 1) {
    return [
      {
        dataUrl,
        widthPx: posterEl.offsetWidth || A4_POSTER_WIDTH_PX,
        heightPx: posterHeightPx,
        isSinglePage: true,
      },
    ];
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = (err) => reject(err);
    image.src = dataUrl;
  });

  const scaleY = posterHeightPx > 0 ? img.naturalHeight / posterHeightPx : 1;
  const results: Array<{ dataUrl: string; widthPx: number; heightPx: number; isSinglePage: boolean }> = [];

  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const sy = Math.max(0, Math.floor(s.startY * scaleY));
    const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.ceil((s.endY - s.startY) * scaleY)));

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, img.naturalWidth, sh);
    }

    results.push({
      dataUrl: canvas.toDataURL('image/png'),
      widthPx: canvas.width,
      heightPx: sh,
      isSinglePage: false,
    });
  }

  return results;
}

export interface TimetableColorsConfig {
  header_bg: string;
  header_border: string;
  header_text: string;
  header_company_text: string;
  outer_border: string;
  banner_bg: string;
  accent_badge_bg: string;
  accent_badge_text: string;
  day_header_bg: string;
  day_header_text: string;
  departure_header_bg: string;
  departure_body_bg: string;
  departure_time_text: string;
  passage_header_bg: string;
  passage_body_bg: string;
  passage_time_text: string;
  legend_time_text: string;
  tariff_bg: string;
  tariff_border: string;
  tariff_text: string;
  footer_bg: string;
  footer_title_text: string;
  date_strip_bg: string;
  date_strip_text: string;
}

export const TIMETABLE_COLORS_STORAGE_KEY = 'vialivre_timetable_colors';

export const DEFAULT_TIMETABLE_COLORS: TimetableColorsConfig = {
  header_bg: '#ff6a00',
  header_border: '#c2410c',
  header_text: '#ffffff',
  header_company_text: '#fef08a',
  outer_border: '#08456c',
  banner_bg: '#f8fafc',
  accent_badge_bg: '#0f172a',
  accent_badge_text: '#facc15',
  day_header_bg: '#08456c',
  day_header_text: '#ffffff',
  departure_header_bg: '#073959',
  departure_body_bg: '#0b5c8f',
  departure_time_text: '#ffffff',
  passage_header_bg: '#0c5f53',
  passage_body_bg: '#0e7264',
  passage_time_text: '#ffffff',
  legend_time_text: '#fef08a',
  tariff_bg: '#ff6a00',
  tariff_border: '#c2410c',
  tariff_text: '#ffffff',
  footer_bg: '#08456c',
  footer_title_text: '#fde047',
  date_strip_bg: '#08456c',
  date_strip_text: '#fde047',
};

export const TIMETABLE_COLOR_PRESETS: Array<{ name: string; colors: TimetableColorsConfig }> = [
  {
    name: 'Clássico Laranja & Azul',
    colors: { ...DEFAULT_TIMETABLE_COLORS },
  },
  {
    name: 'Azul Corporativo',
    colors: {
      ...DEFAULT_TIMETABLE_COLORS,
      header_bg: '#0f3d6e',
      header_border: '#0a2545',
      header_company_text: '#fde047',
      outer_border: '#0a2545',
      day_header_bg: '#144b85',
      departure_header_bg: '#0f3d6e',
      departure_body_bg: '#1d5fa3',
      passage_header_bg: '#0d5e58',
      passage_body_bg: '#0f766e',
      tariff_bg: '#0f3d6e',
      tariff_border: '#0a2545',
      footer_bg: '#0a2545',
      date_strip_bg: '#0a2545',
    },
  },
  {
    name: 'Verde Floresta',
    colors: {
      ...DEFAULT_TIMETABLE_COLORS,
      header_bg: '#15803d',
      header_border: '#14532d',
      header_company_text: '#fef08a',
      outer_border: '#14532d',
      day_header_bg: '#166534',
      departure_header_bg: '#14532d',
      departure_body_bg: '#15803d',
      passage_header_bg: '#0f766e',
      passage_body_bg: '#0d9488',
      tariff_bg: '#15803d',
      tariff_border: '#14532d',
      footer_bg: '#14532d',
      date_strip_bg: '#14532d',
    },
  },
  {
    name: 'Grafite & Amarelo',
    colors: {
      ...DEFAULT_TIMETABLE_COLORS,
      header_bg: '#18181b',
      header_border: '#facc15',
      header_company_text: '#facc15',
      outer_border: '#18181b',
      day_header_bg: '#27272a',
      departure_header_bg: '#18181b',
      departure_body_bg: '#3f3f46',
      passage_header_bg: '#14532d',
      passage_body_bg: '#166534',
      tariff_bg: '#18181b',
      tariff_border: '#facc15',
      tariff_text: '#facc15',
      footer_bg: '#18181b',
      footer_title_text: '#facc15',
      date_strip_bg: '#18181b',
      date_strip_text: '#facc15',
    },
  },
  {
    name: 'Vinho & Dourado',
    colors: {
      ...DEFAULT_TIMETABLE_COLORS,
      header_bg: '#7f1d1d',
      header_border: '#450a0a',
      header_company_text: '#fde68a',
      outer_border: '#450a0a',
      day_header_bg: '#7f1d1d',
      departure_header_bg: '#5c1414',
      departure_body_bg: '#991b1b',
      passage_header_bg: '#78350f',
      passage_body_bg: '#92400e',
      tariff_bg: '#7f1d1d',
      tariff_border: '#450a0a',
      footer_bg: '#450a0a',
      footer_title_text: '#fde68a',
      date_strip_bg: '#450a0a',
      date_strip_text: '#fde68a',
    },
  },
];

const isValidHex = (val: unknown): val is string =>
  typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());

export function resolveTimetableColors(
  customColors?: Partial<TimetableColorsConfig> | null
): TimetableColorsConfig {
  let cached: Partial<TimetableColorsConfig> = {};
  if (!customColors && typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(TIMETABLE_COLORS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') cached = parsed;
      } else {
        const settingsRaw = localStorage.getItem('vialivre_system_settings');
        if (settingsRaw) {
          const parsedSettings = JSON.parse(settingsRaw);
          if (parsedSettings?.timetable_colors && typeof parsedSettings.timetable_colors === 'object') {
            cached = parsedSettings.timetable_colors;
          }
        }
      }
    } catch {}
  }

  const src = customColors && typeof customColors === 'object' ? customColors : cached;
  const result: TimetableColorsConfig = { ...DEFAULT_TIMETABLE_COLORS };
  (Object.keys(DEFAULT_TIMETABLE_COLORS) as Array<keyof TimetableColorsConfig>).forEach((key) => {
    const val = (src as any)?.[key];
    if (isValidHex(val)) {
      result[key] = val.trim();
    }
  });
  return result;
}

export function saveTimetableColorsLocal(colors: TimetableColorsConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(TIMETABLE_COLORS_STORAGE_KEY, JSON.stringify(colors));
  } catch {}
}
