import { BusRoute, Company, RouteStatus, TicketBooth, Trip, User, Vehicle } from '../types';

export type QuickStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

export const isCompanyActive = (company?: Partial<Company> | null): boolean => {
  if (!company) return true;
  if (company.active === false) return false;
  if ((company as any).is_active === false) return false;
  const statusStr = String((company as any).status || '').trim().toUpperCase();
  if (statusStr === 'INACTIVE' || statusStr === 'INATIVO' || statusStr === 'INATIVA') return false;
  return true;
};

export const isBoothActive = (booth?: Partial<TicketBooth> | null): boolean => {
  if (!booth) return true;
  if (booth.active === false) return false;
  if ((booth as any).is_active === false) return false;
  return true;
};

export const isRouteActive = (route?: Partial<BusRoute> | null): boolean => {
  if (!route) return true;
  const raw = String(route.status || '').trim().toUpperCase();
  if (!raw) return true;
  return raw === String(RouteStatus.ACTIVE).toUpperCase() || raw === 'ATIVA' || raw === 'ATIVO' || raw === 'ACTIVE';
};

export const isVehicleActive = (vehicle?: Partial<Vehicle> | null): boolean => {
  if (!vehicle) return true;
  const raw = String(vehicle.status || '').trim().toUpperCase();
  if (!raw) return true;
  return raw === 'ATIVO' || raw === 'ACTIVE';
};

export const isUserActive = (user?: Partial<User> | null): boolean => {
  if (!user) return true;
  if (user.active === false || user.is_active === false) return false;
  const raw = String(user.status || '').trim().toUpperCase();
  if (raw === 'INACTIVE' || raw === 'INATIVO' || raw === 'INATIVA') return false;
  if (user.resignation_date && String(user.resignation_date).trim() !== '') return false;
  return true;
};

export const isTripActiveForStatusFilter = (
  trip: Partial<Trip>,
  routes: BusRoute[] = [],
  companies: Company[] = []
): boolean => {
  const tripStatus = String(trip.status || '').trim().toUpperCase();
  if (tripStatus === 'CANCELADA') return false;

  const route = trip.route_id ? routes.find(r => r.id === trip.route_id) : undefined;
  if (route && !isRouteActive(route)) return false;

  const targetCompanyId = route?.empresa_autuante_id || route?.company_id;
  if (targetCompanyId) {
    const comp = companies.find(c => c.id === targetCompanyId);
    if (comp && !isCompanyActive(comp)) return false;
  }

  return true;
};

export const matchesQuickStatus = (isActive: boolean, filter: QuickStatusFilter): boolean => {
  if (filter === 'ALL') return true;
  return filter === 'ACTIVE' ? isActive : !isActive;
};

export const getQuickStatusLabel = (filter: QuickStatusFilter): string => {
  switch (filter) {
    case 'ACTIVE':
      return 'Ativos';
    case 'INACTIVE':
      return 'Inativos';
    case 'ALL':
    default:
      return 'Todos';
  }
};
