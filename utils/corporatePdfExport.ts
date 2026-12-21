import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { BusRoute, Company, RouteStatus, SystemSettings, Trip, User, Vehicle } from '../types';
import { formatDate, formatDateTime } from './dateFormatter';
import { formatFixed, toNum } from './number';
import {
  QuickStatusFilter,
  getQuickStatusLabel,
  isCompanyActive,
  isRouteActive,
  isTripActiveForStatusFilter,
  isUserActive,
  isVehicleActive,
  matchesQuickStatus,
} from './statusFilter';

export interface CorporateProfile {
  displayName: string;
  tradeName: string;
  cnpj?: string;
  ie?: string;
  addressLine?: string;
  contactLine?: string;
  logoUrl?: string;
}

export interface CorporateHeaderOptions {
  title: string;
  subtitle?: string;
  filterSummary?: string;
  issuerName?: string;
  emissionLabel?: string;
  corporate: CorporateProfile;
  logoDataUrl?: string | null;
}

export interface CorporateDetailedReportSections {
  executiveSummary: boolean;
  trips: boolean;
  routes: boolean;
  vehicles: boolean;
  collaborators: boolean;
  companies: boolean;
}

export interface CorporateDetailedReportParams {
  trips: Trip[];
  routes: BusRoute[];
  vehicles: Vehicle[];
  users: User[];
  companies: Company[];
  systemSettings?: Partial<SystemSettings> | null;
  currentUser?: User | null;
  companyId?: string;
  statusFilter: QuickStatusFilter;
  dateStart?: string;
  dateEnd?: string;
  periodLabel?: string;
  sections: CorporateDetailedReportSections;
  orientation?: 'landscape' | 'portrait';
}

export interface CorporateDetailedReportResult {
  fileName: string;
  totalRecords: number;
}

/**
 * Converte caracteres Unicode não suportados pela fonte Helvetica (WinAnsiEncoding)
 * para equivalentes ASCII/Latin-1 seguros, evitando artefatos como "!’" no PDF.
 */
export const sanitizePdfText = (value?: string | null): string => {
  if (!value) return '';
  return String(value)
    .normalize('NFC')
    .replace(/[\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u2190-\u21FF\u2794-\u27BF\u27F5-\u27FA\u2B95\u25B6\u25BA\u25C4\u25C0]/g, 'x')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '|')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    // Impede que o jsPDF ative codificação UTF-16BE (que gera espaçamento entre letras)
    // ao encontrar qualquer caractere fora de Latin-1/WinAnsi.
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
};

/**
 * Quebra texto respeitando a largura exata da coluna e também quebra
 * palavras contínuas muito longas (e-mails, códigos, razões sociais sem espaço).
 */
const wrapPdfTextToWidth = (doc: jsPDF, rawText: string, maxWidth: number): string[] => {
  const safeMax = Math.max(6, maxWidth);
  const text = sanitizePdfText(rawText) || '-';
  const baseLines = (doc.splitTextToSize(text, safeMax) as string[]) || [text];
  const result: string[] = [];

  for (const line of baseLines) {
    if (doc.getTextWidth(line) <= safeMax) {
      result.push(line);
      continue;
    }
    let chunk = '';
    for (const ch of line) {
      const candidate = chunk + ch;
      if (chunk.length > 0 && doc.getTextWidth(candidate) > safeMax) {
        result.push(chunk);
        chunk = ch;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) result.push(chunk);
  }

  return result.length > 0 ? result : ['-'];
};

const formatCompanyAddress = (c?: Partial<Company> | null): string => {
  if (!c) return '';
  const raw = c as any;
  const street = c.address_street || raw.logradouro || '';
  const num = c.address_number || raw.numero || '';
  const neigh = c.address_neighborhood || raw.bairro || '';
  const city = c.address_city || raw.cidade || raw.city || '';
  const state = c.address_state || raw.uf || raw.state || '';
  const cep = c.cep || raw.address_zip_code || '';

  const parts: string[] = [];
  if (street) parts.push(num ? `${street}, ${num}` : street);
  if (neigh) parts.push(neigh);
  if (city || state) parts.push([city, state].filter(Boolean).join('/'));
  if (cep) parts.push(`CEP ${cep}`);
  return parts.join(' • ');
};

export const resolveCorporateProfile = (
  companies: Company[] = [],
  selectedCompanyId?: string,
  systemSettings?: Partial<SystemSettings> | null
): CorporateProfile => {
  const activeList = companies.filter(isCompanyActive);
  const targetCompany = selectedCompanyId
    ? companies.find(c => c.id === selectedCompanyId)
    : companies.length === 1
      ? companies[0]
      : activeList[0] || companies[0];

  const isGroupScope = !selectedCompanyId && companies.length > 1;
  const sysName = systemSettings?.system_name || systemSettings?.company_name || 'ViaLivre Gestão Transportes';

  if (isGroupScope) {
    const contacts = [systemSettings?.support_phone || targetCompany?.contact_phone, systemSettings?.support_email || targetCompany?.contact_email]
      .filter(Boolean)
      .join(' • ');

    return {
      displayName: sysName,
      tradeName: `Consolidado do Grupo (${companies.length} empresas)`,
      cnpj: targetCompany?.cnpj ? `Matriz ref.: ${targetCompany.cnpj}` : undefined,
      addressLine: formatCompanyAddress(targetCompany) || 'Operação Consolidada Multi-Empresas',
      contactLine: contacts || undefined,
      logoUrl: systemSettings?.system_logo || targetCompany?.logo_url || '/Logo_ViaLivre.png',
    };
  }

  const tradeName =
    targetCompany?.nome_fantasia ||
    targetCompany?.name ||
    systemSettings?.system_name ||
    'ViaLivre Gestão';
  const displayName =
    targetCompany?.razao_social ||
    targetCompany?.nome_fantasia ||
    targetCompany?.name ||
    sysName;

  const contacts = [
    targetCompany?.contact_phone || (targetCompany as any)?.phone || systemSettings?.support_phone,
    targetCompany?.contact_email || (targetCompany as any)?.email || systemSettings?.support_email,
  ]
    .filter(Boolean)
    .join(' • ');

  return {
    displayName,
    tradeName,
    cnpj: targetCompany?.cnpj || undefined,
    ie: targetCompany?.ie || undefined,
    addressLine: formatCompanyAddress(targetCompany) || undefined,
    contactLine: contacts || undefined,
    logoUrl: targetCompany?.logo_url || systemSettings?.system_logo || '/Logo_ViaLivre.png',
  };
};

export const loadImageAsPngDataUrl = (src?: string): Promise<string | null> => {
  return new Promise(resolve => {
    if (!src || typeof window === 'undefined') {
      resolve(null);
      return;
    }

    const trimmed = src.trim();
    if (!trimmed) {
      resolve(null);
      return;
    }

    // Direct PNG/JPEG data URL works without conversion
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(trimmed)) {
      resolve(trimmed);
      return;
    }

    let settled = false;
    const finish = (val: string | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const timer = window.setTimeout(() => finish(null), 3500);
    const img = new Image();
    if (!trimmed.startsWith('data:') && !trimmed.startsWith('/')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || 200;
        const h = img.naturalHeight || 200;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        finish(canvas.toDataURL('image/png'));
      } catch {
        finish(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };

    img.src = trimmed;
  });
};

export const drawCorporatePdfHeader = (
  doc: jsPDF,
  options: CorporateHeaderOptions,
  margin = 12
): number => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  const topY = 10;
  const headerHeight = 31;

  // Main corporate banner background
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(margin, topY, contentWidth, headerHeight, 2.5, 2.5, 'F');

  // Bottom golden accent strip
  doc.setFillColor(250, 204, 21); // yellow-400
  doc.rect(margin, topY + headerHeight - 1.4, contentWidth, 1.4, 'F');

  // Logo box on the left
  const logoBoxSize = 21;
  const logoX = margin + 4.5;
  const logoY = topY + 4.2;

  doc.setFillColor(255, 255, 255);
  doc.roundedRect(logoX, logoY, logoBoxSize, logoBoxSize, 2, 2, 'F');

  if (options.logoDataUrl) {
    try {
      doc.addImage(
        options.logoDataUrl,
        'PNG',
        logoX + 1.2,
        logoY + 1.2,
        logoBoxSize - 2.4,
        logoBoxSize - 2.4,
        undefined,
        'FAST'
      );
    } catch {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text('VL', logoX + logoBoxSize / 2, logoY + logoBoxSize / 2 + 1.5, { align: 'center' });
    }
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('VL', logoX + logoBoxSize / 2, logoY + logoBoxSize / 2 + 1.5, { align: 'center' });
  }

  // Corporate identity block (left-center)
  const infoX = logoX + logoBoxSize + 4.5;
  const rightColWidth = 86;
  const maxIdentityWidth = Math.max(60, contentWidth - (infoX - margin) - rightColWidth - 4);

  doc.setCharSpace(0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(250, 204, 21);
  const corpTitleLines = doc.splitTextToSize(
    sanitizePdfText(options.corporate.tradeName || options.corporate.displayName).toUpperCase(),
    maxIdentityWidth
  );
  doc.text(corpTitleLines[0] || 'VIALIVRE GESTÃO', infoX, topY + 8.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(226, 232, 240);

  let infoCursorY = topY + 13.5;
  if (
    options.corporate.displayName &&
    options.corporate.displayName.toUpperCase() !== options.corporate.tradeName.toUpperCase()
  ) {
    const legalLine = doc.splitTextToSize(sanitizePdfText(options.corporate.displayName), maxIdentityWidth)[0];
    doc.text(legalLine, infoX, infoCursorY);
    infoCursorY += 4;
  }

  const taxParts: string[] = [];
  if (options.corporate.cnpj) taxParts.push(`CNPJ: ${options.corporate.cnpj}`);
  if (options.corporate.ie) taxParts.push(`IE: ${options.corporate.ie}`);
  if (taxParts.length > 0) {
    doc.text(doc.splitTextToSize(sanitizePdfText(taxParts.join('  |  ')), maxIdentityWidth)[0], infoX, infoCursorY);
    infoCursorY += 4;
  }

  if (options.corporate.addressLine) {
    doc.setTextColor(148, 163, 184);
    doc.text(doc.splitTextToSize(sanitizePdfText(options.corporate.addressLine), maxIdentityWidth)[0], infoX, infoCursorY);
    infoCursorY += 3.8;
  }

  if (options.corporate.contactLine) {
    doc.setTextColor(148, 163, 184);
    doc.text(doc.splitTextToSize(sanitizePdfText(options.corporate.contactLine), maxIdentityWidth)[0], infoX, infoCursorY);
  }

  // Document Metadata block (right side)
  const rightX = margin + contentWidth - 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc.splitTextToSize(sanitizePdfText(options.title).toUpperCase(), rightColWidth);
  doc.text(titleLines[0] || 'RELATÓRIO CORPORATIVO', rightX, topY + 8.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  const emission = sanitizePdfText(options.emissionLabel || formatDateTime(new Date()));
  doc.text(`Emissão: ${emission}`, rightX, topY + 13.8, { align: 'right' });

  if (options.issuerName) {
    doc.text(
      doc.splitTextToSize(sanitizePdfText(`Responsável: ${options.issuerName}`), rightColWidth)[0],
      rightX,
      topY + 18.2,
      { align: 'right' }
    );
  }

  if (options.filterSummary) {
    doc.setTextColor(250, 204, 21);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.text(
      doc.splitTextToSize(sanitizePdfText(options.filterSummary), rightColWidth)[0],
      rightX,
      topY + 23.2,
      { align: 'right' }
    );
  } else if (options.subtitle) {
    doc.setTextColor(203, 213, 225);
    doc.text(doc.splitTextToSize(sanitizePdfText(options.subtitle), rightColWidth)[0], rightX, topY + 23.2, { align: 'right' });
  }

  return topY + headerHeight + 5;
};

export const drawCorporatePdfFooters = (
  doc: jsPDF,
  corporateName: string,
  emissionTimestamp = formatDateTime(new Date()),
  margin = 12
): void => {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 11, pageWidth - margin, pageHeight - 11);

    doc.setCharSpace(0);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      sanitizePdfText(`${corporateName} | Documento Corporativo Gerado em ${emissionTimestamp}`),
      margin,
      pageHeight - 6.5
    );
    doc.setFont('helvetica', 'bold');
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
  }
};

export interface ElementPdfWithCorporateHeaderOptions {
  fileName?: string;
  title?: string;
  subtitle?: string;
  filterSummary?: string;
  orientation?: 'portrait' | 'landscape';
  scale?: number;
  companies?: Company[];
  companyId?: string;
  systemSettings?: Partial<SystemSettings> | null;
  currentUser?: User | null;
}

export async function exportElementWithCorporateHeaderToPDF(
  element: HTMLElement,
  options: ElementPdfWithCorporateHeaderOptions = {}
): Promise<void> {
  const {
    fileName = `relatorio_${new Date().toISOString().split('T')[0]}.pdf`,
    title = 'Relatório Operacional',
    subtitle,
    filterSummary,
    orientation,
    scale = 2,
    companies = [],
    companyId,
    systemSettings,
    currentUser,
  } = options;

  const isDark = document.documentElement.classList.contains('dark');
  const corporate = resolveCorporateProfile(companies, companyId, systemSettings);

  const [canvas, logoDataUrl] = await Promise.all([
    html2canvas(element, {
      scale,
      useCORS: true,
      logging: false,
      backgroundColor: isDark ? '#18181b' : '#ffffff',
      windowWidth: element.scrollWidth || window.innerWidth,
      windowHeight: element.scrollHeight || window.innerHeight,
    }),
    loadImageAsPngDataUrl(corporate.logoUrl),
  ]);

  const imgData = canvas.toDataURL('image/png');
  const chosenOrientation = orientation || (canvas.width > canvas.height * 1.15 ? 'landscape' : 'portrait');
  const pdf = new jsPDF({
    orientation: chosenOrientation,
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const footerReserve = 13;

  const headerEndY = drawCorporatePdfHeader(
    pdf,
    {
      title,
      subtitle,
      filterSummary,
      issuerName: currentUser?.full_name || currentUser?.name,
      corporate,
      logoDataUrl,
    },
    margin
  );

  const contentWidth = pageWidth - margin * 2;
  const contentHeight = (canvas.height * contentWidth) / canvas.width;
  const firstPageAvailable = pageHeight - headerEndY - footerReserve;
  const nextPageAvailable = pageHeight - margin - footerReserve;

  // Render captured canvas across one or more pages cleanly
  // Using slice-based vertical clipping via offscreen canvas so page 1 preserves header cleanly
  if (contentHeight <= firstPageAvailable) {
    pdf.addImage(imgData, 'PNG', margin, headerEndY, contentWidth, contentHeight, undefined, 'FAST');
  } else {
    let remainingPx = canvas.height;
    let offsetPx = 0;
    let isFirst = true;

    while (remainingPx > 0) {
      const availMm = isFirst ? firstPageAvailable : nextPageAvailable;
      const targetY = isFirst ? headerEndY : margin;
      const slicePx = Math.min(remainingPx, Math.floor((availMm * canvas.width) / contentWidth));

      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = Math.max(1, slicePx);
      const sCtx = sliceCanvas.getContext('2d');
      if (sCtx) {
        sCtx.drawImage(canvas, 0, offsetPx, canvas.width, slicePx, 0, 0, canvas.width, slicePx);
        const sliceData = sliceCanvas.toDataURL('image/png');
        const sliceHeightMm = (slicePx * contentWidth) / canvas.width;
        if (!isFirst) pdf.addPage();
        pdf.addImage(sliceData, 'PNG', margin, targetY, contentWidth, sliceHeightMm, undefined, 'FAST');
      }

      offsetPx += slicePx;
      remainingPx -= slicePx;
      isFirst = false;
    }
  }

  drawCorporatePdfFooters(pdf, corporate.tradeName, formatDateTime(new Date()), margin);

  pdf.setProperties({
    title: `${corporate.tradeName} - ${title}`,
    creator: 'ViaLivre Gestão',
  });

  pdf.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

interface TableColumn<T> {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
  getValue: (row: T, idx: number) => string;
  getTextColor?: (row: T) => [number, number, number] | null;
}

const formatCurrencyBRL = (val: number): string =>
  val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export async function exportDetailedCorporateReportPdf(
  params: CorporateDetailedReportParams
): Promise<CorporateDetailedReportResult> {
  const {
    trips = [],
    routes = [],
    vehicles = [],
    users = [],
    companies = [],
    systemSettings,
    currentUser,
    companyId = '',
    statusFilter,
    dateStart = '',
    dateEnd = '',
    periodLabel,
    sections,
    orientation = 'landscape',
  } = params;

  const corporate = resolveCorporateProfile(companies, companyId, systemSettings);
  const logoDataUrl = await loadImageAsPngDataUrl(corporate.logoUrl);

  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
  });

  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const footerReserve = 14;
  const emissionStr = formatDateTime(new Date());

  // Filter datasets using active company, date range, and status filter
  const routeBelongsToCompany = (r?: BusRoute | null) => {
    if (!companyId) return true;
    return r?.company_id === companyId || r?.empresa_autuante_id === companyId;
  };

  const filteredCompanies = companies
    .filter(c => (!companyId || c.id === companyId) && matchesQuickStatus(isCompanyActive(c), statusFilter))
    .sort((a, b) => (a.nome_fantasia || a.name || '').localeCompare(b.nome_fantasia || b.name || '', 'pt-BR'));

  const filteredRoutes = routes
    .filter(r => routeBelongsToCompany(r) && matchesQuickStatus(isRouteActive(r), statusFilter))
    .sort((a, b) => (a.prefixo_linha || '').localeCompare(b.prefixo_linha || '', undefined, { numeric: true }));

  const filteredVehicles = vehicles
    .filter(v => (!companyId || v.company_id === companyId) && matchesQuickStatus(isVehicleActive(v), statusFilter))
    .sort((a, b) => (a.prefix || '').localeCompare(b.prefix || '', undefined, { numeric: true }));

  const filteredUsers = users
    .filter(
      u =>
        u.role !== 'PASSENGER' &&
        (!companyId || u.company_id === companyId) &&
        matchesQuickStatus(isUserActive(u), statusFilter)
    )
    .sort((a, b) => (a.full_name || a.name || '').localeCompare(b.full_name || b.name || '', 'pt-BR'));

  const filteredTrips = trips
    .filter(t => {
      const route = routes.find(r => r.id === t.route_id);
      if (companyId && !routeBelongsToCompany(route)) return false;

      if (!matchesQuickStatus(isTripActiveForStatusFilter(t, routes, companies), statusFilter)) return false;

      if (dateStart || dateEnd) {
        const dStr = t.trip_date ? t.trip_date.split('T')[0] : '';
        if (!dStr) return false;
        if (dateStart && dStr < dateStart) return false;
        if (dateEnd && dStr > dateEnd) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateCmp = (b.trip_date || '').localeCompare(a.trip_date || '');
      if (dateCmp !== 0) return dateCmp;
      return (a.departure_time || '').localeCompare(b.departure_time || '');
    });

  // Compute Trip Totals
  let totalPagantes = 0;
  let totalVt = 0;
  let totalImp = 0;
  let totalGrat = 0;
  let totalPax = 0;
  let totalRevenue = 0;

  const tripRows = filteredTrips.map(t => {
    const route = routes.find(r => r.id === t.route_id);
    const routePrice = toNum(route?.price);
    let pag = 0;
    let vt = 0;
    let imp = 0;
    let grat = 0;
    let rev = 0;

    Object.values(t.passengers || {}).forEach((p: any) => {
      const pPag = toNum(p.pagantes);
      const pVt = toNum(p.vale_transporte);
      const pImp = toNum(p.imp_card);
      const pGrat = toNum(p.gratuitos);
      pag += pPag;
      vt += pVt;
      imp += pImp;
      grat += pGrat;
      if (route) {
        rev += (pPag + pVt) * routePrice + pImp * (routePrice * 0.7);
      }
    });

    const pax = pag + vt + imp + grat;
    totalPagantes += pag;
    totalVt += vt;
    totalImp += imp;
    totalGrat += grat;
    totalPax += pax;
    totalRevenue += rev;

    return {
      trip: t,
      route,
      pag,
      vt,
      imp,
      grat,
      pax,
      rev,
    };
  });

  const statusText = getQuickStatusLabel(statusFilter);
  const effectivePeriod =
    periodLabel ||
    (dateStart && dateEnd
      ? `${formatDate(dateStart)} a ${formatDate(dateEnd)}`
      : dateStart
        ? `A partir de ${formatDate(dateStart)}`
        : dateEnd
          ? `Até ${formatDate(dateEnd)}`
          : 'Todo o período');

  const drawHeaderOnCurrentPage = (): number =>
    drawCorporatePdfHeader(
      doc,
      {
        title: 'Relatório Gerencial Detalhado',
        filterSummary: `Status: ${statusText} • Período: ${effectivePeriod}`,
        issuerName: currentUser?.full_name || currentUser?.name || 'Gestor Operacional',
        emissionLabel: emissionStr,
        corporate,
        logoDataUrl,
      },
      margin
    );

  let currentY = drawHeaderOnCurrentPage();

  const ensureSpace = (neededMm: number) => {
    if (currentY + neededMm > pageHeight - footerReserve) {
      doc.addPage();
      currentY = drawHeaderOnCurrentPage();
      return true;
    }
    return false;
  };

  const drawSectionHeading = (label: string, countBadge?: string) => {
    ensureSpace(16);
    doc.setFillColor(241, 245, 249); // slate-100
    doc.roundedRect(margin, currentY, contentWidth, 7.5, 1.5, 1.5, 'F');
    doc.setFillColor(250, 204, 21); // yellow-400 bar
    doc.rect(margin, currentY, 2.2, 7.5, 'F');

    doc.setCharSpace(0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(label).toUpperCase(), margin + 5, currentY + 5);

    if (countBadge) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(sanitizePdfText(countBadge), margin + contentWidth - 4, currentY + 5, { align: 'right' });
    }
    currentY += 10;
  };

  const renderTable = <T,>(
    sectionTitle: string,
    rows: T[],
    columns: TableColumn<T>[],
    emptyMessage: string,
    summaryRow?: string[]
  ) => {
    drawSectionHeading(sectionTitle, `${rows.length} registro(s)`);

    if (rows.length === 0) {
      ensureSpace(10);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(emptyMessage, margin + 4, currentY + 4);
      currentY += 10;
      return;
    }

    // Scale column widths cleanly to fit contentWidth
    const rawSum = columns.reduce((acc, c) => acc + c.width, 0);
    const scaledWidths = columns.map(c => (c.width / rawSum) * contentWidth);

    const drawTableHeader = () => {
      doc.setCharSpace(0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      const wrappedHeaders = columns.map((col, i) =>
        wrapPdfTextToWidth(doc, col.header.toUpperCase(), Math.max(6, scaledWidths[i] - 3.6))
      );
      const maxHeaderLines = Math.max(1, ...wrappedHeaders.map(l => l.length));
      const headerHeight = Math.max(7.2, maxHeaderLines * 3.2 + 3.4);

      doc.setFillColor(30, 41, 59); // slate-800
      doc.rect(margin, currentY, contentWidth, headerHeight, 'F');
      doc.setTextColor(255, 255, 255);

      let x = margin;
      columns.forEach((col, i) => {
        const w = scaledWidths[i];
        const textX =
          col.align === 'right' ? x + w - 2 : col.align === 'center' ? x + w / 2 : x + 2;
        const lines = wrappedHeaders[i];
        const blockH = lines.length * 3.1;
        const startY = currentY + (headerHeight - blockH) / 2 + 2.4;
        lines.forEach((line, lIdx) => {
          doc.text(line, textX, startY + lIdx * 3.1, {
            align: col.align || 'left',
          });
        });
        x += w;
      });
      currentY += headerHeight;
    };

    ensureSpace(16);
    drawTableHeader();

    rows.forEach((row, rowIdx) => {
      doc.setCharSpace(0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      const wrappedCells = columns.map((col, colIdx) => {
        const text = col.getValue(row, rowIdx) || '-';
        return wrapPdfTextToWidth(doc, text, Math.max(6, scaledWidths[colIdx] - 3.8));
      });

      const maxLines = Math.max(1, ...wrappedCells.map(lines => lines.length));
      const lineStep = 3.4;
      const rowHeight = Math.max(6.4, maxLines * lineStep + 2.8);

      if (currentY + rowHeight > pageHeight - footerReserve) {
        doc.addPage();
        currentY = drawHeaderOnCurrentPage();
        drawTableHeader();
      }

      if (rowIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, currentY, contentWidth, rowHeight, 'F');
      }

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(margin, currentY + rowHeight, margin + contentWidth, currentY + rowHeight);

      let x = margin;
      columns.forEach((col, colIdx) => {
        const w = scaledWidths[colIdx];
        if (colIdx > 0) {
          doc.setDrawColor(241, 245, 249);
          doc.setLineWidth(0.15);
          doc.line(x, currentY, x, currentY + rowHeight);
        }
        const customColor = col.getTextColor?.(row);
        if (customColor) {
          doc.setTextColor(customColor[0], customColor[1], customColor[2]);
          doc.setFont('helvetica', 'bold');
        } else {
          doc.setTextColor(30, 41, 59);
          doc.setFont('helvetica', 'normal');
        }
        doc.setCharSpace(0);
        doc.setFontSize(7.1);

        const lines = wrappedCells[colIdx];
        const textX =
          col.align === 'right' ? x + w - 2 : col.align === 'center' ? x + w / 2 : x + 2;
        lines.forEach((line, lIdx) => {
          doc.text(line, textX, currentY + 4.1 + lIdx * lineStep, {
            align: col.align || 'left',
          });
        });

        x += w;
      });

      currentY += rowHeight;
    });

    if (summaryRow && summaryRow.length === columns.length) {
      doc.setCharSpace(0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      const wrappedSummary = columns.map((col, colIdx) =>
        summaryRow[colIdx]
          ? wrapPdfTextToWidth(doc, summaryRow[colIdx], Math.max(6, scaledWidths[colIdx] - 3.6))
          : []
      );
      const maxSumLines = Math.max(1, ...wrappedSummary.map(l => l.length));
      const sumHeight = Math.max(7.2, maxSumLines * 3.3 + 3.0);

      ensureSpace(sumHeight + 2);
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, currentY, contentWidth, sumHeight, 'F');
      doc.setTextColor(15, 23, 42);

      let x = margin;
      columns.forEach((col, colIdx) => {
        const w = scaledWidths[colIdx];
        const lines = wrappedSummary[colIdx];
        const textX =
          col.align === 'right' ? x + w - 2 : col.align === 'center' ? x + w / 2 : x + 2;
        lines.forEach((line, lIdx) => {
          doc.text(line, textX, currentY + 4.6 + lIdx * 3.3, { align: col.align || 'left' });
        });
        x += w;
      });
      currentY += sumHeight;
    }

    currentY += 6;
  };

  // 1. Executive KPI Summary
  if (sections.executiveSummary) {
    drawSectionHeading('Resumo Executivo Consolidado', `Filtro: ${statusText}`);
    ensureSpace(22);

    const kpis = [
      {
        label: 'VIAGENS NO PERÍODO',
        val: `${filteredTrips.length.toLocaleString('pt-BR')}`,
        sub: `${totalPax.toLocaleString('pt-BR')} passageiros totais`,
      },
      {
        label: 'RECEITA ESTIMADA',
        val: formatCurrencyBRL(totalRevenue),
        sub: `Pag: ${totalPagantes} | VT: ${totalVt} | IMP: ${totalImp}`,
      },
      {
        label: 'FROTA FILTRADA',
        val: `${filteredVehicles.length} veículo(s)`,
        sub: `${vehicles.filter(isVehicleActive).length} ativos no cadastro`,
      },
      {
        label: 'ITINERÁRIOS & EQUIPE',
        val: `${filteredRoutes.length} rotas • ${filteredUsers.length} colab.`,
        sub: `${filteredCompanies.length} empresa(s) no escopo`,
      },
    ];

    const gap = 3.5;
    const cardW = (contentWidth - gap * 3) / 4;
    const cardH = 18;

    kpis.forEach((k, idx) => {
      const x = margin + idx * (cardW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(x, currentY, cardW, cardH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(k.label, x + 3.5, currentY + 5);

      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(doc.splitTextToSize(k.val, cardW - 7)[0], x + 3.5, currentY + 11);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(71, 85, 105);
      doc.text(doc.splitTextToSize(k.sub, cardW - 7)[0], x + 3.5, currentY + 15.5);
    });

    currentY += cardH + 7;
  }

  // 2. Trips Detailed Table
  if (sections.trips) {
    renderTable(
      'Detalhamento de Viagens e Faturamento',
      tripRows,
      [
        {
          header: 'Data',
          width: 21,
          getValue: row => formatDate(row.trip.trip_date),
        },
        {
          header: 'Hora',
          width: 14,
          align: 'center',
          getValue: row => row.trip.departure_time || '--:--',
        },
        {
          header: 'Linha / Itinerário',
          width: 64,
          getValue: row =>
            row.route
              ? `${row.route.prefixo_linha ? `[${row.route.prefixo_linha}] ` : ''}${row.route.origin} x ${row.route.destination}`
              : 'Rota não vinculada',
        },
        {
          header: 'Veículo',
          width: 18,
          align: 'center',
          getValue: row => (row.trip.bus_number ? `#${row.trip.bus_number}` : '-'),
        },
        {
          header: 'Motorista',
          width: 40,
          getValue: row => row.trip.driver_name || 'Não informado',
        },
        {
          header: 'Pag.',
          width: 14,
          align: 'right',
          getValue: row => row.pag.toLocaleString('pt-BR'),
        },
        {
          header: 'VT/IMP',
          width: 16,
          align: 'right',
          getValue: row => (row.vt + row.imp).toLocaleString('pt-BR'),
        },
        {
          header: 'Grat.',
          width: 14,
          align: 'right',
          getValue: row => row.grat.toLocaleString('pt-BR'),
        },
        {
          header: 'Tot. Pax',
          width: 16,
          align: 'right',
          getValue: row => row.pax.toLocaleString('pt-BR'),
        },
        {
          header: 'Receita (R$)',
          width: 26,
          align: 'right',
          getValue: row => formatFixed(row.rev),
          getTextColor: () => [5, 150, 105],
        },
        {
          header: 'Status',
          width: 24,
          align: 'center',
          getValue: row => row.trip.status || '-',
          getTextColor: row => {
            if (row.trip.status === 'Cancelada') return [220, 38, 38];
            if (row.trip.status === 'Concluída') return [5, 150, 105];
            return [217, 119, 6];
          },
        },
      ],
      'Nenhuma viagem encontrada para os filtros selecionados.',
      [
        'TOTAIS',
        `${tripRows.length}`,
        '',
        '',
        '',
        totalPagantes.toLocaleString('pt-BR'),
        (totalVt + totalImp).toLocaleString('pt-BR'),
        totalGrat.toLocaleString('pt-BR'),
        totalPax.toLocaleString('pt-BR'),
        formatCurrencyBRL(totalRevenue),
        '',
      ]
    );
  }

  // 3. Routes Detailed Table
  if (sections.routes) {
    renderTable(
      'Relação Detalhada de Itinerários e Tarifas',
      filteredRoutes,
      [
        {
          header: 'Linha',
          width: 22,
          getValue: r => r.prefixo_linha || '-',
        },
        {
          header: 'Tipo',
          width: 26,
          getValue: r => r.route_type || 'URBANO',
        },
        {
          header: 'Origem x Destino',
          width: 78,
          getValue: r => `${r.origin || '-'} x ${r.destination || '-'}`,
        },
        {
          header: 'Empresa Autuante',
          width: 50,
          getValue: r => {
            const comp = companies.find(
              c => c.id === (r.empresa_autuante_id || r.company_id)
            );
            return comp?.nome_fantasia || comp?.name || r.empresa_autuante || '-';
          },
        },
        {
          header: 'Tarifa Base',
          width: 24,
          align: 'right',
          getValue: r => formatCurrencyBRL(toNum(r.price)),
        },
        {
          header: 'Ped./Taxas',
          width: 24,
          align: 'right',
          getValue: r => formatCurrencyBRL(toNum(r.toll) + toNum(r.boarding_fee) + toNum(r.fees)),
        },
        {
          header: 'Tarifa Final',
          width: 25,
          align: 'right',
          getValue: r =>
            formatCurrencyBRL(toNum(r.price) + toNum(r.toll) + toNum(r.boarding_fee) + toNum(r.fees)),
          getTextColor: () => [5, 150, 105],
        },
        {
          header: 'Status',
          width: 22,
          align: 'center',
          getValue: r => r.status || RouteStatus.ACTIVE,
          getTextColor: r => (isRouteActive(r) ? [5, 150, 105] : [220, 38, 38]),
        },
      ],
      'Nenhum itinerário localizado com os filtros selecionados.'
    );
  }

  // 4. Fleet Detailed Table
  if (sections.vehicles) {
    renderTable(
      'Relação Detalhada da Frota de Ônibus',
      filteredVehicles,
      [
        {
          header: 'Prefixo',
          width: 22,
          getValue: v => `#${v.prefix || '-'}`,
        },
        {
          header: 'Placa',
          width: 24,
          getValue: v => v.plate || '-',
        },
        {
          header: 'Modelo Comercial',
          width: 56,
          getValue: v => v.model || '-',
        },
        {
          header: 'Classe',
          width: 30,
          getValue: v => v.vehicle_class || '-',
        },
        {
          header: 'Lugares',
          width: 18,
          align: 'right',
          getValue: v => String(v.capacity || 44),
        },
        {
          header: 'Empresa',
          width: 50,
          getValue: v => {
            const comp = companies.find(c => c.id === v.company_id);
            return comp?.nome_fantasia || comp?.name || v.company_name || '-';
          },
        },
        {
          header: 'Base Operacional',
          width: 38,
          getValue: v => v.base_city || '-',
        },
        {
          header: 'Status',
          width: 26,
          align: 'center',
          getValue: v =>
            v.status === 'MANUTENCAO' ? 'MANUTENÇÃO' : v.status || 'ATIVO',
          getTextColor: v => {
            if (v.status === 'INATIVO') return [220, 38, 38];
            if (v.status === 'MANUTENCAO') return [217, 119, 6];
            return [5, 150, 105];
          },
        },
      ],
      'Nenhum veículo localizado com os filtros selecionados.'
    );
  }

  // 5. Collaborators Detailed Table
  if (sections.collaborators) {
    renderTable(
      'Quadro Detalhado de Colaboradores',
      filteredUsers,
      [
        {
          header: 'Matrícula',
          width: 26,
          getValue: u => u.registration_id || '-',
        },
        {
          header: 'Nome Completo',
          width: 64,
          getValue: u => u.full_name || u.name || '-',
        },
        {
          header: 'Cargo / Função',
          width: 48,
          getValue: u => u.job_title || u.role || '-',
        },
        {
          header: 'CPF',
          width: 32,
          getValue: u => u.cpf || '-',
        },
        {
          header: 'Empresa / Unidade',
          width: 48,
          getValue: u => {
            const comp = companies.find(c => c.id === u.company_id);
            return comp?.nome_fantasia || comp?.name || u.unidade || '-';
          },
        },
        {
          header: 'Admissão',
          width: 25,
          align: 'center',
          getValue: u => (u.admission_date ? formatDate(u.admission_date) : '-'),
        },
        {
          header: 'Status',
          width: 22,
          align: 'center',
          getValue: u => (isUserActive(u) ? 'ATIVO' : 'INATIVO'),
          getTextColor: u => (isUserActive(u) ? [5, 150, 105] : [220, 38, 38]),
        },
      ],
      'Nenhum colaborador localizado com os filtros selecionados.'
    );
  }

  // 6. Companies Detailed Table
  if (sections.companies) {
    renderTable(
      'Empresas Cadastradas no Grupo',
      filteredCompanies,
      [
        {
          header: 'Nome Fantasia',
          width: 52,
          getValue: c => c.nome_fantasia || c.name || '-',
        },
        {
          header: 'Razão Social',
          width: 68,
          getValue: c => c.razao_social || c.name || '-',
        },
        {
          header: 'CNPJ',
          width: 39,
          getValue: c => c.cnpj || '-',
        },
        {
          header: 'Cidade / UF',
          width: 40,
          getValue: c =>
            [c.address_city, c.address_state].filter(Boolean).join(' / ') || '-',
        },
        {
          header: 'Telefone',
          width: 33,
          getValue: c => c.contact_phone || '-',
        },
        {
          header: 'Status',
          width: 24,
          align: 'center',
          getValue: c => (isCompanyActive(c) ? 'ATIVA' : 'INATIVA'),
          getTextColor: c => (isCompanyActive(c) ? [5, 150, 105] : [220, 38, 38]),
        },
      ],
      'Nenhuma empresa localizada com os filtros selecionados.'
    );
  }

  drawCorporatePdfFooters(doc, corporate.tradeName, emissionStr, margin);

  doc.setProperties({
    title: `${corporate.tradeName} - Relatório Gerencial Detalhado`,
    creator: 'ViaLivre Gestão Transportes',
  });

  const safeCorpSlug = corporate.tradeName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  const fileName = `relatorio_corporativo_${safeCorpSlug || 'vialivre'}_${new Date().toISOString().split('T')[0]}.pdf`;
  doc.save(fileName);

  return {
    fileName,
    totalRecords:
      filteredTrips.length +
      filteredRoutes.length +
      filteredVehicles.length +
      filteredUsers.length +
      filteredCompanies.length,
  };
}
