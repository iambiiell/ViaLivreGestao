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
  const loadScore = estimatedRows + legendWeight + obsWeight;

  let densityLevel: PosterTypographyMetrics['densityLevel'] = 'normal';
  if (loadScore <= 8 && totalTimeItems <= 24 && legendCount <= 2 && obsLines <= 2) {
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
      ? timeColumns >= 6
        ? 0.72
        : timeColumns === 5
          ? 0.85
          : timeColumns === 4
            ? 0.94
            : 1.0
      : timeColumns >= 8
        ? 0.82
        : 1.0;
    timeFontPx = clamp(Number((timeFontPx * colScale).toFixed(1)), 9, 18);
    timeGapXPx = clamp(Math.round(timeGapXPx * (timeColumns >= 5 ? 0.65 : 0.85)), 4, 16);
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

  // Tariff & SAC
  const tariffMaxPx = tariffText.length > 18 ? 18 : densityLevel === 'ultra' ? 19 : 22;
  const tariffMinPx = 14;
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
    sacTitlePx,
    sacContactMinPx,
    sacContactMaxPx,
    sacPadY,
    dateStripMinPx,
    dateStripMaxPx,
    dateStripLetterSpacing,
  };
}
