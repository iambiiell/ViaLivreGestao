import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { RouteStatus } from '../types';
import {
  CorporateDetailedReportParams,
  CorporateDetailedReportResult,
  resolveCorporateProfile,
  sanitizePdfText,
} from './corporatePdfExport';
import { formatDate, formatDateTime } from './dateFormatter';
import { formatFixed, toNum } from './number';
import {
  getQuickStatusLabel,
  isCompanyActive,
  isRouteActive,
  isTripActiveForStatusFilter,
  isUserActive,
  isVehicleActive,
  matchesQuickStatus,
} from './statusFilter';

const formatCurrencyBRL = (val: number): string =>
  val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

function makeSectionTitle(title: string, badge?: string): Paragraph {
  const runs: TextRun[] = [
    new TextRun({
      text: title.toUpperCase(),
      bold: true,
      size: 20,
      color: '0F172A',
      font: 'Calibri',
    }),
  ];
  if (badge) {
    runs.push(
      new TextRun({
        text: `   •   ${badge}`,
        bold: false,
        size: 16,
        color: '64748B',
        font: 'Calibri',
      })
    );
  }
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 280, after: 120 },
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F5F9' },
    border: {
      left: { style: BorderStyle.SINGLE, size: 24, color: 'FACC15', space: 8 },
    },
    children: runs,
  });
}

function makeDocxTable<T>(
  rows: T[],
  columns: Array<{
    header: string;
    pct: number;
    align?: 'left' | 'right' | 'center';
    getValue: (row: T, idx: number) => string;
    color?: (row: T) => string | undefined;
  }>,
  summaryRow?: string[],
  emptyMessage = 'Nenhum registro encontrado para os filtros selecionados.'
): Paragraph | Table {
  if (rows.length === 0) {
    return new Paragraph({
      spacing: { before: 60, after: 160 },
      children: [
        new TextRun({
          text: emptyMessage,
          italics: true,
          size: 18,
          color: '64748B',
          font: 'Calibri',
        }),
      ],
    });
  }

  const mapAlign = (a?: 'left' | 'right' | 'center') =>
    a === 'right' ? AlignmentType.RIGHT : a === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;

  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: columns.map(
      col =>
        new TableCell({
          width: { size: col.pct, type: WidthType.PERCENTAGE },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: '1E293B' },
          verticalAlign: VerticalAlign.CENTER,
          borders: cellBorders,
          margins: { top: 80, bottom: 80, left: 100, right: 100 },
          children: [
            new Paragraph({
              alignment: mapAlign(col.align),
              children: [
                new TextRun({
                  text: col.header.toUpperCase(),
                  bold: true,
                  size: 15,
                  color: 'FFFFFF',
                  font: 'Calibri',
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataRows = rows.map(
    (row, idx) =>
      new TableRow({
        cantSplit: true,
        children: columns.map(col => {
          const textColor = col.color?.(row);
          return new TableCell({
            width: { size: col.pct, type: WidthType.PERCENTAGE },
            shading:
              idx % 2 === 1
                ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' }
                : undefined,
            verticalAlign: VerticalAlign.CENTER,
            borders: cellBorders,
            margins: { top: 65, bottom: 65, left: 100, right: 100 },
            children: [
              new Paragraph({
                alignment: mapAlign(col.align),
                children: [
                  new TextRun({
                    text: col.getValue(row, idx) || '-',
                    bold: Boolean(textColor),
                    size: 16,
                    color: textColor || '1E293B',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          });
        }),
      })
  );

  const tableRows: TableRow[] = [headerRow, ...dataRows];

  if (summaryRow && summaryRow.length === columns.length) {
    tableRows.push(
      new TableRow({
        cantSplit: true,
        children: columns.map(
          (col, i) =>
            new TableCell({
              width: { size: col.pct, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'E2E8F0' },
              verticalAlign: VerticalAlign.CENTER,
              borders: cellBorders,
              margins: { top: 80, bottom: 80, left: 100, right: 100 },
              children: [
                new Paragraph({
                  alignment: mapAlign(col.align),
                  children: [
                    new TextRun({
                      text: summaryRow[i] || '',
                      bold: true,
                      size: 16,
                      color: '0F172A',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            })
        ),
      })
    );
  }

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    rows: tableRows,
  });
}

export async function exportDetailedCorporateReportDocx(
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
  const emissionStr = formatDateTime(new Date());

  const routeBelongsToCompany = (r?: { company_id?: string; empresa_autuante_id?: string } | null) => {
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

    return { trip: t, route, pag, vt, imp, grat, pax, rev };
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

  const children: Array<Paragraph | Table> = [];

  // Corporate header banner table
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 60, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: '0F172A' },
              borders: {
                top: { style: BorderStyle.NONE },
                left: { style: BorderStyle.NONE },
                right: { style: BorderStyle.NONE },
                bottom: { style: BorderStyle.SINGLE, size: 24, color: 'FACC15' },
              },
              margins: { top: 180, bottom: 180, left: 200, right: 160 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: (corporate.tradeName || corporate.displayName).toUpperCase(),
                      bold: true,
                      size: 26,
                      color: 'FACC15',
                      font: 'Calibri',
                    }),
                  ],
                }),
                ...(corporate.cnpj
                  ? [
                      new Paragraph({
                        spacing: { before: 40 },
                        children: [
                          new TextRun({
                            text: `CNPJ: ${corporate.cnpj}${corporate.ie ? `  |  IE: ${corporate.ie}` : ''}`,
                            size: 16,
                            color: 'E2E8F0',
                            font: 'Calibri',
                          }),
                        ],
                      }),
                    ]
                  : []),
                ...(corporate.addressLine
                  ? [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: corporate.addressLine,
                            size: 15,
                            color: 'CBD5E1',
                            font: 'Calibri',
                          }),
                        ],
                      }),
                    ]
                  : []),
                ...(corporate.contactLine
                  ? [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: corporate.contactLine,
                            size: 15,
                            color: 'CBD5E1',
                            font: 'Calibri',
                          }),
                        ],
                      }),
                    ]
                  : []),
              ],
            }),
            new TableCell({
              width: { size: 40, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: '0F172A' },
              verticalAlign: VerticalAlign.CENTER,
              borders: {
                top: { style: BorderStyle.NONE },
                left: { style: BorderStyle.NONE },
                right: { style: BorderStyle.NONE },
                bottom: { style: BorderStyle.SINGLE, size: 24, color: 'FACC15' },
              },
              margins: { top: 180, bottom: 180, left: 160, right: 200 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({
                      text: 'RELATÓRIO GERENCIAL DETALHADO',
                      bold: true,
                      size: 20,
                      color: 'FFFFFF',
                      font: 'Calibri',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  spacing: { before: 40 },
                  children: [
                    new TextRun({
                      text: `Emissão: ${emissionStr}`,
                      size: 16,
                      color: 'CBD5E1',
                      font: 'Calibri',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({
                      text: `Responsável: ${currentUser?.full_name || currentUser?.name || 'Gestor Operacional'}`,
                      size: 16,
                      color: 'CBD5E1',
                      font: 'Calibri',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  spacing: { before: 40 },
                  children: [
                    new TextRun({
                      text: `Status: ${statusText} | Período: ${effectivePeriod}`,
                      bold: true,
                      size: 15,
                      color: 'FACC15',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 1. Executive summary
  if (sections.executiveSummary) {
    children.push(makeSectionTitle('Resumo Executivo Consolidado', `Filtro: ${statusText}`));
    const kpis = [
      {
        label: 'VIAGENS NO PERÍODO',
        val: filteredTrips.length.toLocaleString('pt-BR'),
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
        val: `${filteredRoutes.length} rotas | ${filteredUsers.length} colab.`,
        sub: `${filteredCompanies.length} empresa(s) no escopo`,
      },
    ];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: [
          new TableRow({
            cantSplit: true,
            children: kpis.map(
              k =>
                new TableCell({
                  width: { size: 25, type: WidthType.PERCENTAGE },
                  shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' },
                  borders: cellBorders,
                  margins: { top: 100, bottom: 100, left: 120, right: 120 },
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({ text: k.label, bold: true, size: 14, color: '64748B', font: 'Calibri' }),
                      ],
                    }),
                    new Paragraph({
                      spacing: { before: 40, after: 20 },
                      children: [
                        new TextRun({ text: k.val, bold: true, size: 22, color: '0F172A', font: 'Calibri' }),
                      ],
                    }),
                    new Paragraph({
                      children: [
                        new TextRun({ text: k.sub, size: 14, color: '475569', font: 'Calibri' }),
                      ],
                    }),
                  ],
                })
            ),
          }),
        ],
      })
    );
  }

  // 2. Trips
  if (sections.trips) {
    children.push(makeSectionTitle('Detalhamento de Viagens e Faturamento', `${tripRows.length} registro(s)`));
    children.push(
      makeDocxTable(
        tripRows,
        [
          { header: 'Data', pct: 8, getValue: r => formatDate(r.trip.trip_date) },
          { header: 'Hora', pct: 6, align: 'center', getValue: r => r.trip.departure_time || '--:--' },
          {
            header: 'Linha / Itinerário',
            pct: 24,
            getValue: r =>
              r.route
                ? `${r.route.prefixo_linha ? `[${r.route.prefixo_linha}] ` : ''}${r.route.origin} x ${r.route.destination}`
                : 'Rota não vinculada',
          },
          { header: 'Veículo', pct: 7, align: 'center', getValue: r => (r.trip.bus_number ? `#${r.trip.bus_number}` : '-') },
          { header: 'Motorista', pct: 15, getValue: r => r.trip.driver_name || 'Não informado' },
          { header: 'Pag.', pct: 5, align: 'right', getValue: r => r.pag.toLocaleString('pt-BR') },
          { header: 'VT/IMP', pct: 6, align: 'right', getValue: r => (r.vt + r.imp).toLocaleString('pt-BR') },
          { header: 'Grat.', pct: 5, align: 'right', getValue: r => r.grat.toLocaleString('pt-BR') },
          { header: 'Tot. Pax', pct: 6, align: 'right', getValue: r => r.pax.toLocaleString('pt-BR') },
          {
            header: 'Receita (R$)',
            pct: 10,
            align: 'right',
            getValue: r => formatFixed(r.rev),
            color: () => '059669',
          },
          {
            header: 'Status',
            pct: 8,
            align: 'center',
            getValue: r => r.trip.status || '-',
            color: r =>
              r.trip.status === 'Cancelada'
                ? 'DC2626'
                : r.trip.status === 'Concluída'
                  ? '059669'
                  : 'D97706',
          },
        ],
        [
          'TOTAIS',
          String(tripRows.length),
          '',
          '',
          '',
          totalPagantes.toLocaleString('pt-BR'),
          (totalVt + totalImp).toLocaleString('pt-BR'),
          totalGrat.toLocaleString('pt-BR'),
          totalPax.toLocaleString('pt-BR'),
          formatCurrencyBRL(totalRevenue),
          '',
        ],
        'Nenhuma viagem encontrada para os filtros selecionados.'
      )
    );
  }

  // 3. Routes
  if (sections.routes) {
    children.push(makeSectionTitle('Relação Detalhada de Itinerários e Tarifas', `${filteredRoutes.length} registro(s)`));
    children.push(
      makeDocxTable(
        filteredRoutes,
        [
          { header: 'Linha', pct: 9, getValue: r => r.prefixo_linha || '-' },
          { header: 'Tipo', pct: 10, getValue: r => r.route_type || 'URBANO' },
          { header: 'Origem x Destino', pct: 28, getValue: r => `${sanitizePdfText(r.origin) || '-'} x ${sanitizePdfText(r.destination) || '-'}` },
          {
            header: 'Empresa Autuante',
            pct: 18,
            getValue: r => {
              const comp = companies.find(c => c.id === (r.empresa_autuante_id || r.company_id));
              return comp?.nome_fantasia || comp?.name || r.empresa_autuante || '-';
            },
          },
          { header: 'Tarifa Base', pct: 9, align: 'right', getValue: r => formatCurrencyBRL(toNum(r.price)) },
          {
            header: 'Ped./Taxas',
            pct: 9,
            align: 'right',
            getValue: r => formatCurrencyBRL(toNum(r.toll) + toNum(r.boarding_fee) + toNum(r.fees)),
          },
          {
            header: 'Tarifa Final',
            pct: 9,
            align: 'right',
            getValue: r => formatCurrencyBRL(toNum(r.price) + toNum(r.toll) + toNum(r.boarding_fee) + toNum(r.fees)),
            color: () => '059669',
          },
          {
            header: 'Status',
            pct: 8,
            align: 'center',
            getValue: r => r.status || RouteStatus.ACTIVE,
            color: r => (isRouteActive(r) ? '059669' : 'DC2626'),
          },
        ],
        undefined,
        'Nenhum itinerário localizado com os filtros selecionados.'
      )
    );
  }

  // 4. Vehicles
  if (sections.vehicles) {
    children.push(makeSectionTitle('Relação Detalhada da Frota de Ônibus', `${filteredVehicles.length} registro(s)`));
    children.push(
      makeDocxTable(
        filteredVehicles,
        [
          { header: 'Prefixo', pct: 9, getValue: v => `#${v.prefix || '-'}` },
          { header: 'Placa', pct: 10, getValue: v => v.plate || '-' },
          { header: 'Modelo Comercial', pct: 22, getValue: v => v.model || '-' },
          { header: 'Classe', pct: 11, getValue: v => v.vehicle_class || '-' },
          { header: 'Lugares', pct: 7, align: 'right', getValue: v => String(v.capacity || 44) },
          {
            header: 'Empresa',
            pct: 18,
            getValue: v => {
              const comp = companies.find(c => c.id === v.company_id);
              return comp?.nome_fantasia || comp?.name || v.company_name || '-';
            },
          },
          { header: 'Base Operacional', pct: 13, getValue: v => v.base_city || '-' },
          {
            header: 'Status',
            pct: 10,
            align: 'center',
            getValue: v => (v.status === 'MANUTENCAO' ? 'MANUTENÇÃO' : v.status || 'ATIVO'),
            color: v => (v.status === 'INATIVO' ? 'DC2626' : v.status === 'MANUTENCAO' ? 'D97706' : '059669'),
          },
        ],
        undefined,
        'Nenhum veículo localizado com os filtros selecionados.'
      )
    );
  }

  // 5. Collaborators
  if (sections.collaborators) {
    children.push(makeSectionTitle('Quadro Detalhado de Colaboradores', `${filteredUsers.length} registro(s)`));
    children.push(
      makeDocxTable(
        filteredUsers,
        [
          { header: 'Matrícula', pct: 10, getValue: u => u.registration_id || '-' },
          { header: 'Nome Completo', pct: 25, getValue: u => u.full_name || u.name || '-' },
          { header: 'Cargo / Função', pct: 18, getValue: u => u.job_title || u.role || '-' },
          { header: 'CPF', pct: 12, getValue: u => u.cpf || '-' },
          {
            header: 'Empresa / Unidade',
            pct: 18,
            getValue: u => {
              const comp = companies.find(c => c.id === u.company_id);
              return comp?.nome_fantasia || comp?.name || u.unidade || '-';
            },
          },
          { header: 'Admissão', pct: 9, align: 'center', getValue: u => (u.admission_date ? formatDate(u.admission_date) : '-') },
          {
            header: 'Status',
            pct: 8,
            align: 'center',
            getValue: u => (isUserActive(u) ? 'ATIVO' : 'INATIVO'),
            color: u => (isUserActive(u) ? '059669' : 'DC2626'),
          },
        ],
        undefined,
        'Nenhum colaborador localizado com os filtros selecionados.'
      )
    );
  }

  // 6. Companies
  if (sections.companies) {
    children.push(makeSectionTitle('Empresas Cadastradas no Grupo', `${filteredCompanies.length} registro(s)`));
    children.push(
      makeDocxTable(
        filteredCompanies,
        [
          { header: 'Nome Fantasia', pct: 21, getValue: c => c.nome_fantasia || c.name || '-' },
          { header: 'Razão Social', pct: 27, getValue: c => c.razao_social || c.name || '-' },
          { header: 'CNPJ', pct: 15, getValue: c => c.cnpj || '-' },
          {
            header: 'Cidade / UF',
            pct: 15,
            getValue: c => [c.address_city, c.address_state].filter(Boolean).join(' / ') || '-',
          },
          { header: 'Telefone', pct: 13, getValue: c => c.contact_phone || '-' },
          {
            header: 'Status',
            pct: 9,
            align: 'center',
            getValue: c => (isCompanyActive(c) ? 'ATIVA' : 'INATIVA'),
            color: c => (isCompanyActive(c) ? '059669' : 'DC2626'),
          },
        ],
        undefined,
        'Nenhuma empresa localizada com os filtros selecionados.'
      )
    );
  }

  const doc = new Document({
    creator: 'ViaLivre Gestão Transportes',
    title: `${corporate.tradeName} - Relatório Gerencial Detalhado`,
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: 600, right: 600, bottom: 600, left: 600 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${corporate.tradeName}  •  Gerado em ${emissionStr}  •  Página `,
                    size: 14,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 14,
                    bold: true,
                    color: '475569',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    text: ' de ',
                    size: 14,
                    color: '64748B',
                    font: 'Calibri',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 14,
                    bold: true,
                    color: '475569',
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeCorpSlug = corporate.tradeName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  const fileName = `relatorio_corporativo_${safeCorpSlug || 'vialivre'}_${new Date().toISOString().split('T')[0]}.docx`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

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
