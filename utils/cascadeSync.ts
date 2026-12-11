import {
  BusRoute,
  BusStation,
  City,
  Company,
  RoleConfig,
  SystemSettings,
  TicketBooth,
  Trip,
  User,
  Vehicle,
} from '../types';
import { TableName, db } from '../services/database';

const normalizeText = (v?: string | null): string =>
  (v || '').trim().replace(/\s+/g, ' ').toLowerCase();

const onlyDigits = (v?: string | null): string => (v || '').replace(/\D/g, '');

const uniqueNormalizedNames = (values: Array<string | undefined | null>): Set<string> => {
  const out = new Set<string>();
  values.forEach((v) => {
    const n = normalizeText(v);
    if (n) out.add(n);
  });
  return out;
};

export const buildStationCombinedAddressFromBooth = (booth: Partial<TicketBooth> | any): string => {
  if (!booth) return '';
  const logradouro = (booth.address_street || booth.street || booth.logradouro || '').trim();
  const number = (booth.address_number || booth.number || booth.numero || '').trim();
  const complement = (booth.address_complement || booth.complement || booth.complemento || '').trim();
  const bairro = (booth.address_neighborhood || booth.neighborhood || booth.bairro || '').trim();
  const cidade = (booth.address_city || booth.city || booth.cidade || '').trim();
  const estado = (booth.address_state || booth.state || booth.uf || '').trim();
  const cep = (booth.cep || booth.address_zip_code || booth.zip_code || '').trim();

  if (!logradouro && !cidade) return '';

  const line1 = [logradouro, number].filter(Boolean).join(', ');
  const line1WithComp = complement ? `${line1} - ${complement}` : line1;
  const line2 = bairro;
  const line3 = [cidade, estado].filter(Boolean).join(' - ');
  const line4 = cep ? `CEP: ${cep}` : '';

  return [
    [line1WithComp, line2].filter(Boolean).join(' - '),
    line3,
    line4,
  ]
    .filter(Boolean)
    .join(', ');
};

export const parseStationAddressFields = (addr: string) => {
  if (!addr) {
    return {
      cep: '',
      address_street: '',
      address_neighborhood: '',
      address_city: '',
      address_state: '',
      address_number: '',
      address_complement: '',
    };
  }

  let cep = '';
  const cepMatch = addr.match(/CEP:\s*([0-9\-]+)/i);
  if (cepMatch) cep = cepMatch[1].trim();

  let address_street = '';
  let address_number = '';
  let address_complement = '';
  let address_neighborhood = '';
  let address_city = '';
  let address_state = '';

  const parts = addr.split(',').map((p) => p.trim());
  if (parts.length >= 1) address_street = parts[0];

  if (parts.length >= 2) {
    const dashSplit = parts[1].split('-').map((p) => p.trim());
    if (dashSplit.length > 0) address_number = dashSplit[0];
    if (dashSplit.length > 1) address_complement = dashSplit[1];
  }

  if (parts.length >= 3) {
    address_neighborhood = parts[2];
  }

  if (parts.length >= 4) {
    const cityState = parts[3].split('-').map((p) => p.trim());
    if (cityState.length > 0) address_city = cityState[0];
    if (cityState.length > 1) address_state = cityState[1];
  }

  return {
    cep,
    address_street,
    address_neighborhood,
    address_city,
    address_state,
    address_number,
    address_complement,
  };
};

const buildShortAddress = (obj: {
  address_street?: string;
  address_number?: string;
  address_city?: string;
  address_state?: string;
}): string => {
  const street = (obj.address_street || '').trim();
  const num = (obj.address_number || '').trim();
  const city = (obj.address_city || '').trim();
  const state = (obj.address_state || '').trim();
  const left = [street, num].filter(Boolean).join(', ');
  const right = [city, state].filter(Boolean).join('/');
  return [left, right].filter(Boolean).join(' - ');
};

export interface CascadeCollectionsContext {
  companies: Company[];
  routes: BusRoute[];
  vehicles: Vehicle[];
  users: User[];
  cities: City[];
  busStations: BusStation[];
  ticketBooths: TicketBooth[];
  trips: Trip[];
  reports?: any[];
  roleConfigs?: RoleConfig[];
  systemSettings?: SystemSettings | null;
}

export interface CascadeStateSetters {
  setCompanies?: (updater: (prev: Company[]) => Company[]) => void;
  setRoutes?: (updater: (prev: BusRoute[]) => BusRoute[]) => void;
  setVehicles?: (updater: (prev: Vehicle[]) => Vehicle[]) => void;
  setUsers?: (updater: (prev: User[]) => User[]) => void;
  setCities?: (updater: (prev: City[]) => City[]) => void;
  setBusStations?: (updater: (prev: BusStation[]) => BusStation[]) => void;
  setTicketBooths?: (updater: (prev: TicketBooth[]) => TicketBooth[]) => void;
  setTrips?: (updater: (prev: Trip[]) => Trip[]) => void;
  setReports?: (updater: (prev: any[]) => any[]) => void;
  setSystemSettings?: (updater: (prev: SystemSettings) => SystemSettings) => void;
  setCurrentUser?: (updater: (prev: User | null) => User | null) => void;
}

async function safePersistUpdates<T extends { id: string }>(
  table: TableName,
  items: T[]
): Promise<void> {
  if (!items || items.length === 0) return;
  await Promise.allSettled(
    items.map((item) => db.update(table, item as any, { silent: true }))
  );
}

async function fetchSafely<T>(table: TableName): Promise<T[]> {
  try {
    const res = await db.fetchAll<T>(table);
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

export async function runCascadeSyncForUpdate(
  table: TableName,
  previousItem: any,
  updatedItem: any,
  collections: CascadeCollectionsContext,
  setters: CascadeStateSetters = {}
): Promise<number> {
  if (!updatedItem || !updatedItem.id) return 0;

  const prev = previousItem || {};
  let totalUpdatedCount = 0;

  const applyListPatch = <T extends { id: string }>(
    list: T[],
    patchFn: (item: T) => T | null,
    setter?: (updater: (prevList: T[]) => T[]) => void
  ): T[] => {
    const changed: T[] = [];
    list.forEach((item) => {
      const updated = patchFn(item);
      if (updated) changed.push(updated);
    });
    if (changed.length > 0 && setter) {
      const byId = new Map(changed.map((c) => [c.id, c]));
      setter((curr) => curr.map((x) => byId.get(x.id) || x));
    }
    totalUpdatedCount += changed.length;
    return changed;
  };

  if (table === 'companies') {
    const comp = updatedItem as Company & { trade_name?: string; corporate_name?: string };
    const prevComp = prev as Partial<Company> & { trade_name?: string; corporate_name?: string };
    const newDisplayName = (comp.nome_fantasia || comp.name || comp.trade_name || comp.razao_social || comp.corporate_name || '').trim();
    const newCorporateName = (comp.razao_social || comp.corporate_name || newDisplayName).trim();
    const prevNames = uniqueNormalizedNames([
      prevComp.nome_fantasia,
      prevComp.name,
      prevComp.razao_social,
      prevComp.trade_name,
      prevComp.corporate_name,
      comp.nome_fantasia,
      comp.name,
      comp.razao_social,
      comp.trade_name,
      comp.corporate_name,
    ]);
    const prevCnpjDigits = onlyDigits(prevComp.cnpj || comp.cnpj);
    const newShortAddr = buildShortAddress(comp);
    const prevCepDigits = onlyDigits(prevComp.cep);
    const prevStreetNorm = normalizeText(prevComp.address_street);
    const prevNumNorm = normalizeText(prevComp.address_number);

    const routesList = collections.routes.length > 0 ? collections.routes : await fetchSafely<BusRoute>('routes');
    const vehiclesList = collections.vehicles.length > 0 ? collections.vehicles : await fetchSafely<Vehicle>('vehicles');
    const usersList = collections.users.length > 0 ? collections.users : await fetchSafely<User>('users');
    const boothsList = collections.ticketBooths.length > 0 ? collections.ticketBooths : await fetchSafely<TicketBooth>('ticket_booths');
    const stationsList = collections.busStations.length > 0 ? collections.busStations : await fetchSafely<BusStation>('bus_stations');

    // 1. Routes: empresa_autuante & empresa_autuante_id
    const changedRoutes = applyListPatch(
      routesList,
      (route) => {
        const matchesDirectId =
          route.empresa_autuante_id === comp.id ||
          (!route.empresa_autuante_id && route.company_id === comp.id);
        const matchesName =
          prevNames.has(normalizeText(route.empresa_autuante)) ||
          prevNames.has(normalizeText(route.empresa_autuante_id));
        if (!matchesDirectId && !matchesName) return null;

        const nextAutuante = newDisplayName || route.empresa_autuante || '';
        const shouldNormalizeAutuanteId =
          !route.empresa_autuante_id ||
          prevNames.has(normalizeText(route.empresa_autuante_id));
        const nextAutuanteId = shouldNormalizeAutuanteId ? comp.id : route.empresa_autuante_id;
        if (
          route.empresa_autuante === nextAutuante &&
          route.empresa_autuante_id === nextAutuanteId
        ) {
          return null;
        }
        return {
          ...route,
          empresa_autuante: nextAutuante,
          empresa_autuante_id: nextAutuanteId,
        };
      },
      setters.setRoutes
    );

    // 2. Vehicles: company_name, empresa, nome_da_empresa, and address if matched previous company address
    const changedVehicles = applyListPatch(
      vehiclesList,
      (veh) => {
        const rawVeh = veh as any;
        const matchesId = veh.company_id === comp.id;
        const matchesName =
          prevNames.has(normalizeText(veh.company_name)) ||
          prevNames.has(normalizeText(rawVeh.empresa)) ||
          prevNames.has(normalizeText(rawVeh.nome_da_empresa));
        if (!matchesId && !matchesName) return null;

        let dirty = false;
        const next: any = { ...veh };
        if (newDisplayName && veh.company_name !== newDisplayName) {
          next.company_name = newDisplayName;
          dirty = true;
        }
        if (veh.company_id !== comp.id) {
          next.company_id = comp.id;
          dirty = true;
        }
        if ('empresa' in rawVeh && rawVeh.empresa !== newDisplayName) {
          next.empresa = newDisplayName;
          dirty = true;
        }
        if ('nome_da_empresa' in rawVeh && rawVeh.nome_da_empresa !== newDisplayName) {
          next.nome_da_empresa = newDisplayName;
          dirty = true;
        }
        const vehMatchedPrevAddr =
          (prevCepDigits && onlyDigits(rawVeh.cep) === prevCepDigits) ||
          (prevStreetNorm &&
            normalizeText(rawVeh.address_street) === prevStreetNorm &&
            (!prevNumNorm || normalizeText(rawVeh.address_number) === prevNumNorm));
        if (vehMatchedPrevAddr) {
          next.cep = comp.cep || '';
          next.address_street = comp.address_street || '';
          next.address_number = comp.address_number || '';
          next.address_neighborhood = comp.address_neighborhood || '';
          next.address_city = comp.address_city || '';
          next.address_state = comp.address_state || '';
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setVehicles
    );

    // 3. Users: unidade & org_* fields
    const changedUsers = applyListPatch(
      usersList,
      (usr) => {
        const rawUsr = usr as any;
        const matchesId = usr.company_id === comp.id;
        const matchesName =
          prevNames.has(normalizeText(usr.unidade)) ||
          prevNames.has(normalizeText(rawUsr.org_name)) ||
          prevNames.has(normalizeText(rawUsr.org_trading_name));
        if (!matchesId && !matchesName) return null;

        let dirty = false;
        const next: any = { ...usr };
        if (!usr.company_id) {
          next.company_id = comp.id;
          dirty = true;
        }
        if (newDisplayName && usr.unidade !== newDisplayName) {
          next.unidade = newDisplayName;
          dirty = true;
        }
        if ('org_name' in rawUsr && rawUsr.org_name !== newCorporateName) {
          next.org_name = newCorporateName;
          dirty = true;
        }
        if ('org_trading_name' in rawUsr && rawUsr.org_trading_name !== newDisplayName) {
          next.org_trading_name = newDisplayName;
          dirty = true;
        }
        if ('org_address' in rawUsr && newShortAddr && rawUsr.org_address !== newShortAddr) {
          next.org_address = newShortAddr;
          dirty = true;
        }
        if ('org_phone' in rawUsr && comp.contact_phone && rawUsr.org_phone !== comp.contact_phone) {
          next.org_phone = comp.contact_phone;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setUsers
    );

    if (changedUsers.length > 0 && setters.setCurrentUser) {
      setters.setCurrentUser((curr) => {
        if (!curr) return curr;
        const updatedCurr = changedUsers.find((u) => u.id === curr.id);
        return updatedCurr ? { ...curr, ...updatedCurr } : curr;
      });
    }

    // 4. Ticket booths sharing the exact previous company address
    const changedBooths = applyListPatch(
      boothsList,
      (booth) => {
        if (booth.company_id !== comp.id) return null;
        const boothMatchedPrevAddr =
          (prevCepDigits &&
            onlyDigits(booth.cep) === prevCepDigits &&
            prevStreetNorm &&
            normalizeText(booth.address_street) === prevStreetNorm &&
            (!prevNumNorm || normalizeText(booth.address_number) === prevNumNorm)) ||
          false;
        if (!boothMatchedPrevAddr) return null;

        const nextBooth: TicketBooth = {
          ...booth,
          cep: comp.cep || booth.cep,
          address_street: comp.address_street || booth.address_street,
          address_number: comp.address_number || booth.address_number,
          address_neighborhood: comp.address_neighborhood || booth.address_neighborhood,
          address_city: comp.address_city || booth.address_city,
          address_state: comp.address_state || booth.address_state,
          address_complement: comp.address_complement ?? booth.address_complement,
        };
        if (
          nextBooth.cep === booth.cep &&
          nextBooth.address_street === booth.address_street &&
          nextBooth.address_number === booth.address_number &&
          nextBooth.address_neighborhood === booth.address_neighborhood &&
          nextBooth.address_city === booth.address_city &&
          nextBooth.address_state === booth.address_state
        ) {
          return null;
        }
        return nextBooth;
      },
      setters.setTicketBooths
    );

    // Also update any BusStations that were mirroring the updated booths
    const changedStationsFromCompany: BusStation[] = [];
    if (changedBooths.length > 0) {
      for (const updatedBooth of changedBooths) {
        const oldBooth = boothsList.find((b) => b.id === updatedBooth.id);
        if (!oldBooth) continue;
        const oldBoothAddr = normalizeText(buildStationCombinedAddressFromBooth(oldBooth));
        const newBoothAddr = buildStationCombinedAddressFromBooth(updatedBooth);
        if (!newBoothAddr) continue;

        const matchingStations = applyListPatch(
          stationsList,
          (station) => {
            if (
              station.id === updatedBooth.bus_station_id ||
              (oldBoothAddr && normalizeText(station.address) === oldBoothAddr)
            ) {
              if (station.address === newBoothAddr) return null;
              return { ...station, address: newBoothAddr };
            }
            return null;
          },
          setters.setBusStations
        );
        changedStationsFromCompany.push(...matchingStations);
      }
    }

    // 5. Remote / non-App-state collections: imp_cards, job_vacancies, ticket_sales, bilhetes_passagem, ticketing_config, system_settings
    const [impCards, jobVacancies, ticketSales, bilhetes, ticketingConfigs] = await Promise.all([
      fetchSafely<any>('imp_cards'),
      fetchSafely<any>('job_vacancies'),
      fetchSafely<any>('ticket_sales'),
      fetchSafely<any>('bilhetes_passagem'),
      fetchSafely<any>('ticketing_config'),
    ]);

    const changedImpCards = impCards
      .map((card) => {
        const matchesId = card.company_id === comp.id;
        const matchesName = prevNames.has(normalizeText(card.company_name));
        if (!matchesId && !matchesName) return null;
        const nextName = newDisplayName || card.company_name;
        const nextLogo = comp.logo_url !== undefined ? comp.logo_url : card.company_logo;
        if (card.company_name === nextName && card.company_logo === nextLogo && card.company_id === comp.id) {
          return null;
        }
        return {
          ...card,
          company_id: comp.id,
          company_name: nextName,
          company_logo: nextLogo,
        };
      })
      .filter(Boolean);

    const changedVacancies = jobVacancies
      .map((vac) => {
        const matchesId = vac.company_id === comp.id;
        const matchesName = prevNames.has(normalizeText(vac.company_name));
        if (!matchesId && !matchesName) return null;
        const nextName = newDisplayName || vac.company_name;
        if (vac.company_name === nextName && vac.company_id === comp.id) return null;
        return { ...vac, company_id: comp.id, company_name: nextName };
      })
      .filter(Boolean);

    const companyRouteIds = new Set(
      collections.routes
        .filter((r) => r.company_id === comp.id || r.empresa_autuante_id === comp.id)
        .map((r) => r.id)
    );

    const patchSaleCompanyData = (sale: any) => {
      if (!sale?.company_data || typeof sale.company_data !== 'object') return null;
      const cdCnpj = onlyDigits(sale.company_data.cnpj);
      const matchesCnpj = prevCnpjDigits && cdCnpj && cdCnpj === prevCnpjDigits;
      const matchesName = prevNames.has(normalizeText(sale.company_data.name));
      const matchesRoute = sale.route_id && companyRouteIds.has(sale.route_id) && prevNames.size === 0;
      if (!matchesCnpj && !matchesName && !matchesRoute) return null;

      const nextCompanyData = {
        ...sale.company_data,
        name: newDisplayName || sale.company_data.name,
        cnpj: comp.cnpj || sale.company_data.cnpj,
        ie: comp.ie !== undefined ? comp.ie : sale.company_data.ie,
        address: newShortAddr || sale.company_data.address,
        address_street: comp.address_street ?? sale.company_data.address_street,
        address_number: comp.address_number ?? sale.company_data.address_number,
        address_city: comp.address_city ?? sale.company_data.address_city,
        address_state: comp.address_state ?? sale.company_data.address_state,
      };

      if (JSON.stringify(nextCompanyData) === JSON.stringify(sale.company_data)) return null;
      return { ...sale, company_data: nextCompanyData };
    };

    const changedSales = ticketSales.map(patchSaleCompanyData).filter(Boolean);
    const changedBilhetes = bilhetes.map(patchSaleCompanyData).filter(Boolean);

    const changedTicketingConfigs = ticketingConfigs
      .map((cfg) => {
        const cfgCnpj = onlyDigits(cfg.cnpj);
        const matchesCnpj = prevCnpjDigits && cfgCnpj && cfgCnpj === prevCnpjDigits;
        const matchesName = prevNames.has(normalizeText(cfg.company_name));
        if (!matchesCnpj && !matchesName) return null;
        const fullAddr = buildStationCombinedAddressFromBooth({
          address_street: comp.address_street,
          address_number: comp.address_number,
          address_complement: comp.address_complement,
          address_neighborhood: comp.address_neighborhood,
          address_city: comp.address_city,
          address_state: comp.address_state,
          cep: comp.cep,
        });
        const nextCfg = {
          ...cfg,
          company_name: newDisplayName || cfg.company_name,
          cnpj: comp.cnpj || cfg.cnpj,
          ie_empresa: comp.ie !== undefined ? comp.ie : cfg.ie_empresa,
          address: fullAddr || newShortAddr || cfg.address,
          sac_telefone: comp.contact_phone || cfg.sac_telefone,
          logo_url: comp.logo_url !== undefined ? comp.logo_url : cfg.logo_url,
        };
        if (
          nextCfg.company_name === cfg.company_name &&
          nextCfg.cnpj === cfg.cnpj &&
          nextCfg.ie_empresa === cfg.ie_empresa &&
          nextCfg.address === cfg.address &&
          nextCfg.sac_telefone === cfg.sac_telefone &&
          nextCfg.logo_url === cfg.logo_url
        ) {
          return null;
        }
        return nextCfg;
      })
      .filter(Boolean);

    let changedSysSettings: SystemSettings | null = null;
    if (collections.systemSettings && prevNames.has(normalizeText(collections.systemSettings.company_name))) {
      const nextSettings: SystemSettings = {
        ...collections.systemSettings,
        company_name: newDisplayName || collections.systemSettings.company_name,
        ...(prevComp.contact_phone &&
        collections.systemSettings.support_phone === prevComp.contact_phone &&
        comp.contact_phone
          ? { support_phone: comp.contact_phone }
          : {}),
        ...(prevComp.contact_email &&
        collections.systemSettings.support_email === prevComp.contact_email &&
        comp.contact_email
          ? { support_email: comp.contact_email }
          : {}),
      };
      if (JSON.stringify(nextSettings) !== JSON.stringify(collections.systemSettings)) {
        changedSysSettings = nextSettings;
        setters.setSystemSettings?.(() => nextSettings);
      }
    }

    totalUpdatedCount +=
      changedImpCards.length +
      changedVacancies.length +
      changedSales.length +
      changedBilhetes.length +
      changedTicketingConfigs.length +
      (changedSysSettings ? 1 : 0);

    await Promise.all([
      safePersistUpdates('routes', changedRoutes),
      safePersistUpdates('vehicles', changedVehicles),
      safePersistUpdates('users', changedUsers),
      safePersistUpdates('ticket_booths', changedBooths),
      safePersistUpdates('bus_stations', changedStationsFromCompany),
      safePersistUpdates('imp_cards', changedImpCards),
      safePersistUpdates('job_vacancies', changedVacancies),
      safePersistUpdates('ticket_sales', changedSales),
      safePersistUpdates('bilhetes_passagem', changedBilhetes),
      safePersistUpdates('ticketing_config', changedTicketingConfigs),
      ...(changedSysSettings ? [safePersistUpdates('system_settings', [changedSysSettings])] : []),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'ticket_booths') {
    const booth = updatedItem as TicketBooth;
    const prevBooth = prev as Partial<TicketBooth>;
    const oldStationAddr = normalizeText(buildStationCombinedAddressFromBooth(prevBooth));
    const newStationAddr = buildStationCombinedAddressFromBooth(booth);
    const prevBoothNames = uniqueNormalizedNames([prevBooth.name, booth.name]);
    const prevBoothCnpjDigits = onlyDigits(prevBooth.cnpj || booth.cnpj);
    const newBoothShortAddr = buildShortAddress(booth);

    // 1. Sync BusStation address if a station copied its address from this booth or is explicitly linked
    const changedStations = applyListPatch(
      collections.busStations,
      (station) => {
        if (!newStationAddr) return null;
        const stationAddrNorm = normalizeText(station.address).replace(/\./g, '');
        const oldAddrComparable = oldStationAddr.replace(/\./g, '');
        const matchesLinked = booth.bus_station_id && station.id === booth.bus_station_id;
        const matchesCopiedAddr = Boolean(oldAddrComparable && stationAddrNorm === oldAddrComparable);
        if (!matchesLinked && !matchesCopiedAddr) return null;
        if (matchesLinked && oldAddrComparable && stationAddrNorm !== oldAddrComparable && stationAddrNorm !== '') {
          return null;
        }
        if (station.address === newStationAddr) return null;
        return { ...station, address: newStationAddr };
      },
      setters.setBusStations
    );

    // 2. Sync booth_data in ticket_sales and bilhetes_passagem
    const [ticketSales, bilhetes] = await Promise.all([
      fetchSafely<any>('ticket_sales'),
      fetchSafely<any>('bilhetes_passagem'),
    ]);

    const patchSaleBoothData = (sale: any) => {
      const matchesId = sale.booth_id === booth.id;
      const bd = sale.booth_data;
      const matchesMeta =
        bd &&
        typeof bd === 'object' &&
        ((prevBoothCnpjDigits && onlyDigits(bd.cnpj) === prevBoothCnpjDigits) ||
          prevBoothNames.has(normalizeText(bd.name)));
      if (!matchesId && !matchesMeta) return null;
      if (!bd || typeof bd !== 'object') return null;

      const nextBoothData = {
        ...bd,
        name: booth.name,
        cnpj: booth.cnpj,
        ie: booth.ie || 'ISENTO',
        phone: booth.phone,
        address_street: booth.address_street,
        address_number: booth.address_number,
        address_city: booth.address_city,
        address_state: booth.address_state,
        address: newBoothShortAddr || bd.address,
      };
      if (JSON.stringify(nextBoothData) === JSON.stringify(bd)) return null;
      return { ...sale, booth_data: nextBoothData };
    };

    const changedSales = ticketSales.map(patchSaleBoothData).filter(Boolean);
    const changedBilhetes = bilhetes.map(patchSaleBoothData).filter(Boolean);
    totalUpdatedCount += changedSales.length + changedBilhetes.length;

    await Promise.all([
      safePersistUpdates('bus_stations', changedStations),
      safePersistUpdates('ticket_sales', changedSales),
      safePersistUpdates('bilhetes_passagem', changedBilhetes),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'bus_stations') {
    const station = updatedItem as BusStation;
    const prevStation = prev as Partial<BusStation>;
    const prevNameNorm = normalizeText(prevStation.name);
    const prevAddrNorm = normalizeText(prevStation.address);
    const parsedAddr = parseStationAddressFields(station.address || '');

    // 1. TicketBooths linked to this bus_station
    const changedBooths = applyListPatch(
      collections.ticketBooths,
      (booth) => {
        const matchesId = booth.bus_station_id === station.id;
        const matchesName = Boolean(prevNameNorm && normalizeText(booth.station_name) === prevNameNorm);
        if (!matchesId && !matchesName) return null;

        let dirty = false;
        const next: TicketBooth = { ...booth };
        if (next.station_name !== station.name) {
          next.station_name = station.name;
          dirty = true;
        }
        if (next.bus_station_id !== station.id) {
          next.bus_station_id = station.id;
          dirty = true;
        }
        const boothCombinedNorm = normalizeText(buildStationCombinedAddressFromBooth(booth));
        if (prevAddrNorm && boothCombinedNorm === prevAddrNorm && parsedAddr.address_street) {
          next.cep = parsedAddr.cep || next.cep;
          next.address_street = parsedAddr.address_street || next.address_street;
          next.address_number = parsedAddr.address_number || next.address_number;
          next.address_complement = parsedAddr.address_complement;
          next.address_neighborhood = parsedAddr.address_neighborhood || next.address_neighborhood;
          next.address_city = parsedAddr.address_city || next.address_city;
          next.address_state = parsedAddr.address_state || next.address_state;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setTicketBooths
    );

    // 2. Trips referencing station name in origin_terminal / destination_terminal
    const changedTrips = applyListPatch(
      collections.trips,
      (trip) => {
        if (!prevNameNorm) return null;
        const raw = trip as any;
        let dirty = false;
        const next: any = { ...trip };
        if (normalizeText(raw.origin_terminal) === prevNameNorm && raw.origin_terminal !== station.name) {
          next.origin_terminal = station.name;
          dirty = true;
        }
        if (normalizeText(raw.destination_terminal) === prevNameNorm && raw.destination_terminal !== station.name) {
          next.destination_terminal = station.name;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setTrips
    );

    await Promise.all([
      safePersistUpdates('ticket_booths', changedBooths),
      safePersistUpdates('trips', changedTrips),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'cities') {
    const city = updatedItem as City;
    const prevCity = prev as Partial<City>;
    const prevNameNorm = normalizeText(prevCity.name);

    // 1. Routes
    const changedRoutes = applyListPatch(
      collections.routes,
      (route) => {
        const raw = route as any;
        let dirty = false;
        const next: any = { ...route };
        if (raw.municipality_id === city.id || (prevNameNorm && normalizeText(route.city) === prevNameNorm)) {
          if (route.city !== city.name) {
            next.city = city.name;
            dirty = true;
          }
        }
        if (prevNameNorm && normalizeText(raw.origin_city) === prevNameNorm && raw.origin_city !== city.name) {
          next.origin_city = city.name;
          dirty = true;
        }
        if (prevNameNorm && normalizeText(raw.destination_city) === prevNameNorm && raw.destination_city !== city.name) {
          next.destination_city = city.name;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setRoutes
    );

    // 2. Vehicles
    const changedVehicles = applyListPatch(
      collections.vehicles,
      (veh) => {
        if (!prevNameNorm) return null;
        const raw = veh as any;
        let dirty = false;
        const next: any = { ...veh };
        if (normalizeText(veh.base_city) === prevNameNorm && veh.base_city !== city.name) {
          next.base_city = city.name;
          dirty = true;
        }
        if (normalizeText(raw.cidade_atuacao) === prevNameNorm && raw.cidade_atuacao !== city.name) {
          next.cidade_atuacao = city.name;
          dirty = true;
        }
        if (normalizeText(raw.address_city) === prevNameNorm && raw.address_city !== city.name) {
          next.address_city = city.name;
          if (city.state) next.address_state = city.state;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setVehicles
    );

    // 3. Users
    const changedUsers = applyListPatch(
      collections.users,
      (usr) => {
        const raw = usr as any;
        const matchesId = usr.work_municipality_id === city.id;
        const matchesName = prevNameNorm && normalizeText(raw.work_municipality) === prevNameNorm;
        const matchesAddrCity = prevNameNorm && normalizeText(usr.address_city) === prevNameNorm;
        if (!matchesId && !matchesName && !matchesAddrCity) return null;

        let dirty = false;
        const next: any = { ...usr };
        if ((matchesId || matchesName) && raw.work_municipality !== city.name) {
          next.work_municipality = city.name;
          dirty = true;
        }
        if (matchesAddrCity && usr.address_city !== city.name) {
          next.address_city = city.name;
          if (city.state) next.address_state = city.state;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setUsers
    );

    // 4. Bus Stations
    const changedStations = applyListPatch(
      collections.busStations,
      (station) => {
        if (!prevNameNorm) return null;
        const raw = station as any;
        if (normalizeText(raw.city || raw.cidade) !== prevNameNorm) return null;
        const next: any = { ...station };
        let dirty = false;
        if ('city' in raw && raw.city !== city.name) {
          next.city = city.name;
          dirty = true;
        }
        if ('cidade' in raw && raw.cidade !== city.name) {
          next.cidade = city.name;
          dirty = true;
        }
        if (city.state && 'state' in raw && raw.state !== city.state) {
          next.state = city.state;
          dirty = true;
        }
        if (city.state && 'uf' in raw && raw.uf !== city.state) {
          next.uf = city.state;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setBusStations
    );

    await Promise.all([
      safePersistUpdates('routes', changedRoutes),
      safePersistUpdates('vehicles', changedVehicles),
      safePersistUpdates('users', changedUsers),
      safePersistUpdates('bus_stations', changedStations),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'routes') {
    const route = updatedItem as BusRoute;
    const prevRoute = prev as Partial<BusRoute>;

    // 1. Trips linked to route
    const changedTrips = applyListPatch(
      collections.trips,
      (trip) => {
        if (trip.route_id !== route.id) return null;
        const raw = trip as any;
        if (route.company_id && prevRoute.company_id !== route.company_id && raw.company_id !== route.company_id) {
          return { ...trip, company_id: route.company_id } as Trip;
        }
        return null;
      },
      setters.setTrips
    );

    // 2. TicketSales & Bilhetes referencing this route
    const [ticketSales, bilhetes] = await Promise.all([
      fetchSafely<any>('ticket_sales'),
      fetchSafely<any>('bilhetes_passagem'),
    ]);

    const patchSaleRoute = (sale: any) => {
      if (sale.route_id !== route.id) return null;
      let dirty = false;
      const next: any = { ...sale };
      if (route.origin && (!sale.origin_name || sale.origin_name === prevRoute.origin) && sale.origin_name !== route.origin) {
        next.origin_name = route.origin;
        dirty = true;
      }
      if (
        route.destination &&
        (!sale.destination_name || sale.destination_name === prevRoute.destination) &&
        sale.destination_name !== route.destination
      ) {
        next.destination_name = route.destination;
        dirty = true;
      }
      if (sale.routes && typeof sale.routes === 'object') {
        const nextRoutes = {
          ...sale.routes,
          origin: route.origin,
          destination: route.destination,
          name: route.name || `${route.origin} x ${route.destination}`,
        };
        if (JSON.stringify(nextRoutes) !== JSON.stringify(sale.routes)) {
          next.routes = nextRoutes;
          dirty = true;
        }
      }
      if (sale.route_data && typeof sale.route_data === 'object') {
        const nextRouteData = {
          ...sale.route_data,
          prefixo_linha: route.prefixo_linha,
          origin: route.origin,
          destination: route.destination,
          empresa_autuante: route.empresa_autuante,
        };
        if (JSON.stringify(nextRouteData) !== JSON.stringify(sale.route_data)) {
          next.route_data = nextRouteData;
          dirty = true;
        }
      }
      return dirty ? next : null;
    };

    const changedSales = ticketSales.map(patchSaleRoute).filter(Boolean);
    const changedBilhetes = bilhetes.map(patchSaleRoute).filter(Boolean);
    totalUpdatedCount += changedSales.length + changedBilhetes.length;

    await Promise.all([
      safePersistUpdates('trips', changedTrips),
      safePersistUpdates('ticket_sales', changedSales),
      safePersistUpdates('bilhetes_passagem', changedBilhetes),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'vehicles') {
    const vehicle = updatedItem as Vehicle;
    const prevVehicle = prev as Partial<Vehicle>;
    const prevPrefix = (prevVehicle.prefix || '').trim();
    const newPrefix = (vehicle.prefix || '').trim();

    // 1. Trips referencing vehicle_id or bus_number === prevPrefix
    const changedTrips = applyListPatch(
      collections.trips,
      (trip) => {
        const raw = trip as any;
        const matchesId = raw.vehicle_id === vehicle.id;
        const matchesPrefix = Boolean(prevPrefix && trip.bus_number === prevPrefix);
        const matchesRepl = Boolean(prevPrefix && raw.replacement_bus_number === prevPrefix);
        if (!matchesId && !matchesPrefix && !matchesRepl) return null;

        let dirty = false;
        const next: any = { ...trip };
        if ((matchesId || matchesPrefix) && newPrefix) {
          if (trip.bus_number !== newPrefix) {
            next.bus_number = newPrefix;
            dirty = true;
          }
          if ('vehicle_prefix' in raw && raw.vehicle_prefix !== newPrefix) {
            next.vehicle_prefix = newPrefix;
            dirty = true;
          }
        }
        if (matchesRepl && newPrefix && raw.replacement_bus_number !== newPrefix) {
          next.replacement_bus_number = newPrefix;
          dirty = true;
        }
        if ((matchesId || matchesPrefix) && vehicle.company_id && raw.company_id !== vehicle.company_id) {
          next.company_id = vehicle.company_id;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setTrips
    );

    // 2. Schedules, TicketSales & Bilhetes referencing vehicle_prefix
    const [schedules, ticketSales, bilhetes] = await Promise.all([
      fetchSafely<any>('schedules'),
      fetchSafely<any>('ticket_sales'),
      fetchSafely<any>('bilhetes_passagem'),
    ]);

    const changedSchedules = schedules
      .map((sch) => {
        const matchesId = sch.vehicle_id === vehicle.id;
        const matchesPrefix = Boolean(prevPrefix && sch.bus_number === prevPrefix);
        if ((!matchesId && !matchesPrefix) || !newPrefix || sch.bus_number === newPrefix) return null;
        return { ...sch, bus_number: newPrefix };
      })
      .filter(Boolean);

    const patchSaleVehicle = (sale: any) => {
      if (!prevPrefix || sale.vehicle_prefix !== prevPrefix) return null;
      if (sale.vehicle_prefix === newPrefix && sale.vehicle_model === vehicle.model) return null;
      return {
        ...sale,
        vehicle_prefix: newPrefix || sale.vehicle_prefix,
        vehicle_model: vehicle.model || sale.vehicle_model,
      };
    };

    const changedSales = ticketSales.map(patchSaleVehicle).filter(Boolean);
    const changedBilhetes = bilhetes.map(patchSaleVehicle).filter(Boolean);
    totalUpdatedCount += changedSchedules.length + changedSales.length + changedBilhetes.length;

    await Promise.all([
      safePersistUpdates('trips', changedTrips),
      safePersistUpdates('schedules', changedSchedules),
      safePersistUpdates('ticket_sales', changedSales),
      safePersistUpdates('bilhetes_passagem', changedBilhetes),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'users') {
    const user = updatedItem as User;
    const prevUser = prev as Partial<User>;
    const newName = (user.full_name || user.name || '').trim();
    const prevNames = uniqueNormalizedNames([prevUser.full_name, prevUser.name]);
    if (!newName) return 0;

    // 1. Trips (driver_name, conductor_name, fiscal_name)
    const changedTrips = applyListPatch(
      collections.trips,
      (trip) => {
        let dirty = false;
        const next: Trip = { ...trip };
        if (trip.driver_id === user.id && trip.driver_name !== newName) {
          next.driver_name = newName;
          dirty = true;
        }
        if (trip.conductor_id === user.id && trip.conductor_name !== newName) {
          next.conductor_name = newName;
          dirty = true;
        }
        if (trip.fiscal_id === user.id && trip.fiscal_name !== newName) {
          next.fiscal_name = newName;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setTrips
    );

    // 2. Vehicles (conductor_name, default_conductor_name, driver_name)
    const changedVehicles = applyListPatch(
      collections.vehicles,
      (veh) => {
        const raw = veh as any;
        let dirty = false;
        const next: any = { ...veh };
        if (veh.conductor_id === user.id && veh.conductor_name !== newName) {
          next.conductor_name = newName;
          dirty = true;
        }
        if (veh.default_conductor_id === user.id && veh.default_conductor_name !== newName) {
          next.default_conductor_name = newName;
          dirty = true;
        }
        if (raw.driver_id === user.id && raw.driver_name !== newName) {
          next.driver_name = newName;
          dirty = true;
        }
        return dirty ? next : null;
      },
      setters.setVehicles
    );

    // 3. TicketBooths (booth_manager)
    const changedBooths = applyListPatch(
      collections.ticketBooths,
      (booth) => {
        if (!prevNames.has(normalizeText(booth.booth_manager))) return null;
        if (booth.booth_manager === newName) return null;
        return { ...booth, booth_manager: newName };
      },
      setters.setTicketBooths
    );

    // 4. Reports / occurrences (technician_name)
    const changedReports = collections.reports
      ? applyListPatch(
          collections.reports,
          (rep) => {
            if (!prevNames.has(normalizeText(rep.technician_name))) return null;
            if (rep.technician_name === newName) return null;
            return { ...rep, technician_name: newName };
          },
          setters.setReports
        )
      : [];

    // 5. Schedules
    const schedules = await fetchSafely<any>('schedules');
    const changedSchedules = schedules
      .map((sch) => {
        let dirty = false;
        const next = { ...sch };
        if (sch.driver_id === user.id && sch.driver_name !== newName) {
          next.driver_name = newName;
          dirty = true;
        }
        if (sch.conductor_id === user.id && sch.conductor_name !== newName) {
          next.conductor_name = newName;
          dirty = true;
        }
        if (sch.fiscal_id === user.id && sch.fiscal_name !== newName) {
          next.fiscal_name = newName;
          dirty = true;
        }
        return dirty ? next : null;
      })
      .filter(Boolean);

    totalUpdatedCount += changedSchedules.length;

    await Promise.all([
      safePersistUpdates('trips', changedTrips),
      safePersistUpdates('vehicles', changedVehicles),
      safePersistUpdates('ticket_booths', changedBooths),
      safePersistUpdates('occurrences', changedReports),
      safePersistUpdates('schedules', changedSchedules),
    ]);

    return totalUpdatedCount;
  }

  if (table === 'role_configs') {
    const role = updatedItem as RoleConfig;
    const prevRole = prev as Partial<RoleConfig>;
    const prevNameNorm = normalizeText(prevRole.name || role.name);
    if (!prevNameNorm) return 0;

    const usersList = collections.users.length > 0 ? collections.users : await fetchSafely<User>('users');
    const changedUsers = applyListPatch(
      usersList,
      (usr) => {
        if (normalizeText(usr.job_title) !== prevNameNorm) return null;
        const nextJobTitle = role.name;
        const nextPermissions = Array.isArray(role.permissions) ? role.permissions : usr.permissions;
        if (
          usr.job_title === nextJobTitle &&
          JSON.stringify(usr.permissions || []) === JSON.stringify(nextPermissions || [])
        ) {
          return null;
        }
        return {
          ...usr,
          job_title: nextJobTitle,
          permissions: nextPermissions,
        };
      },
      setters.setUsers
    );

    await safePersistUpdates('users', changedUsers);
    return totalUpdatedCount;
  }

  return 0;
}
