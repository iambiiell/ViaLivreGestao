import { Company, SystemSettings, User } from '../types';
import { exportElementWithCorporateHeaderToPDF } from './corporatePdfExport';

export interface PDFExportOptions {
  fileName?: string;
  title?: string;
  subtitle?: string;
  filterSummary?: string;
  orientation?: 'portrait' | 'landscape';
  unit?: 'mm' | 'pt';
  format?: 'a4' | 'letter';
  companyName?: string;
  companies?: Company[];
  companyId?: string;
  systemSettings?: Partial<SystemSettings> | null;
  currentUser?: User | null;
  scale?: number;
}

/**
 * Exports an HTML element directly to a formatted PDF with corporate header and footers.
 */
export async function exportElementToPDF(
  element: HTMLElement,
  options: PDFExportOptions = {}
): Promise<void> {
  const effectiveCompanies: Company[] =
    options.companies && options.companies.length > 0
      ? options.companies
      : options.companyName
        ? [
            {
              id: options.companyId || 'default',
              name: options.companyName,
              nome_fantasia: options.companyName,
              razao_social: options.companyName,
              cnpj: '',
              active: true,
              contact_email: '',
              contact_phone: '',
            },
          ]
        : [];

  await exportElementWithCorporateHeaderToPDF(element, {
    fileName: options.fileName,
    title: options.title || 'Relatório de Gestão de Frotas',
    subtitle: options.subtitle,
    filterSummary: options.filterSummary,
    orientation: options.orientation,
    scale: options.scale,
    companies: effectiveCompanies,
    companyId: options.companyId,
    systemSettings: options.systemSettings,
    currentUser: options.currentUser,
  });
}
