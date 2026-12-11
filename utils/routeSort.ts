import { BusRoute, Company } from '../types';

export const compareRoutesLikeMainScreen = (a: BusRoute, b: BusRoute): number => {
  const prefixCmp = (a.prefixo_linha || '').localeCompare(b.prefixo_linha || '', undefined, {
    numeric: true,
  });
  if (prefixCmp !== 0) return prefixCmp;

  const originCmp = (a.origin || '').localeCompare(b.origin || '', undefined, {
    numeric: true,
  });
  if (originCmp !== 0) return originCmp;

  return (a.destination || '').localeCompare(b.destination || '', undefined, {
    numeric: true,
  });
};

export const sortRoutesLikeMainScreen = (routes: BusRoute[]): BusRoute[] => {
  return [...(routes || [])].sort(compareRoutesLikeMainScreen);
};

export const routeMatchesCompanyOrAutuante = (
  route: BusRoute,
  companyOrFilter: Company | string
): boolean => {
  if (typeof companyOrFilter === 'string') {
    const filter = companyOrFilter.trim();
    if (!filter) return true;
    const target = filter.toLowerCase();
    return Boolean(
      route.empresa_autuante_id === filter ||
        route.company_id === filter ||
        (route.empresa_autuante || '').trim().toLowerCase() === target
    );
  }

  const company = companyOrFilter;
  const candidateNames = [company.nome_fantasia, company.name, company.razao_social]
    .map((v) => (v || '').trim().toLowerCase())
    .filter(Boolean);

  if (route.empresa_autuante_id === company.id || route.company_id === company.id) {
    return true;
  }

  const routeAutuante = (route.empresa_autuante || '').trim().toLowerCase();
  const routeCompanyRaw = (route.company_id || '').trim().toLowerCase();

  return candidateNames.some((n) => n === routeAutuante || n === routeCompanyRaw);
};
