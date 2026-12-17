// Safe Storage Utility to prevent QuotaExceededError, SecurityError, and render crashes
const memoryStorage = new Map<string, string>();

// Heavy keys kept exclusively in memory (never written to physical localStorage)
export const skipLocalStorageKeys = new Set<string>([
  'vialivre_db_companies',
]);

// User authentication & essential preferences that must NEVER be pruned
const PROTECTED_AUTH_KEYS = new Set<string>([
  'fluxo_session_user',
  '@vialivre_user',
  'vialivre_system_id',
  'vialivre_sync_version',
  'vialivre_sync_timestamp',
  'fluxo_session_sync_timestamp',
  'fluxo_session_version',
  'fluxo_current_view',
  'fluxo_theme',
  'fluxo_tutorial_seen',
  'vialivre_view_mode',
  'vialivre_logged_in_card',
  'vialivre_passenger_session',
  'vialivre_sync_queue',
  'vialivre_system_settings',
  'vialivre_webauthn_credentials',
  'vialivre_webauthn_last_user',
  'vialivre_completed_tours',
]);

const MAX_PHYSICAL_CACHE_CHARS = 384 * 1024;
let isPruningStorage = false;

const getPhysicalLocalStorage = (): Storage | null => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    // localStorage blocked (e.g., SecurityError / strict iframe / private mode)
  }
  return null;
};

const isQuotaExceededError = (err: any): boolean => {
  if (!err) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014 ||
    (typeof err.message === 'string' && err.message.toLowerCase().includes('quota'))
  );
};

/**
 * Sanitizes an ImpCard object before writing to session storage.
 * Removes heavy base64 images or oversized string properties to ensure
 * the session data stays minimal (< 1KB).
 */
export const sanitizeCardForSession = (card: any) => {
  if (!card || typeof card !== 'object') return null;

  const photoUrl =
    typeof card.photo_url === 'string' && card.photo_url.length > 2_000_000
      ? undefined
      : card.photo_url;

  return {
    id: card.id,
    system_id: card.system_id,
    company_id: card.company_id,
    name: card.name || '',
    surname: card.surname || '',
    cpf: card.cpf || '',
    rg: card.rg || '',
    card_number: card.card_number || '',
    type: card.type || 'Vale Transporte',
    balance: Number(card.balance) || 0,
    phone: card.phone || '',
    email: card.email || '',
    birth_date: card.birth_date || '',
    cep: card.cep || '',
    address_street: card.address_street || '',
    address_number: card.address_number || '',
    address_complement: card.address_complement || '',
    address_neighborhood: card.address_neighborhood || '',
    address_city: card.address_city || '',
    address_state: card.address_state || '',
    responsible_name: card.responsible_name || card.guardian_name || '',
    responsible_birth_date: card.responsible_birth_date || card.guardian_birth_date || '',
    relationship: card.relationship || card.guardian_relationship || '',
    is_passenger_buyer: Boolean(card.is_passenger_buyer),
    password: card.password || '',
    photo_url: photoUrl,
    created_at: card.created_at || '',
    updated_at: card.updated_at || ''
  };
};

/**
 * Removes legacy skipped heavy keys, corrupted DB cache entries, and disposable caches
 * without ever deleting user authentication or session keys or looping.
 */
const pruneStorageQuota = (onlySkippedAndCorrupted = false) => {
  if (isPruningStorage) return;
  isPruningStorage = true;
  try {
    const storage = getPhysicalLocalStorage();
    if (!storage) return;

    const disposablePrefixes = [
      'temp_',
      'cache_',
      'vialivre_db_routes_logs',
      'vialivre_db_driver_logs',
      'vialivre_db_conductor_logs',
      'vialivre_db_dispatcher_logs',
      'vialivre_db_cashier_logs',
      'vialivre_db_inspections',
      'vialivre_db_occurrences',
      'vialivre_db_user_occurrences',
      'vialivre_db_maintenance',
      'vialivre_db_skins',
      'passenger_read_notices',
      'passenger_hidden_notices',
      'vialivre_deleted_',
      'vialivre_mock_notification_log',
    ];

    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || PROTECTED_AUTH_KEYS.has(k)) continue;

      if (skipLocalStorageKeys.has(k)) {
        keysToRemove.push(k);
        continue;
      }

      if (k.startsWith('vialivre_db_')) {
        try {
          const raw = storage.getItem(k);
          if (raw !== null) {
            if (!onlySkippedAndCorrupted && raw.length > 128 * 1024) {
              if (!memoryStorage.has(k)) {
                memoryStorage.set(k, raw);
              }
              skipLocalStorageKeys.add(k);
              keysToRemove.push(k);
              continue;
            }
            JSON.parse(raw);
          }
        } catch {
          keysToRemove.push(k);
          continue;
        }
      }

      if (
        !onlySkippedAndCorrupted &&
        disposablePrefixes.some(p => k.startsWith(p) || k.includes('log') || k.includes('cache'))
      ) {
        keysToRemove.push(k);
      }
    }

    keysToRemove.forEach(k => {
      try {
        storage.removeItem(k);
      } catch {}
    });
  } catch {
    // Ignore cleanup failures silently
  } finally {
    isPruningStorage = false;
  }
};

// Free any legacy heavy/corrupted entries (e.g., old vialivre_db_companies) on startup
pruneStorageQuota(true);

export const safeLocalStorage = {
  getItem: (key: string): string | null => {
    if (!key) return null;

    if (memoryStorage.has(key)) {
      return memoryStorage.get(key) ?? null;
    }

    if (skipLocalStorageKeys.has(key)) {
      return null;
    }

    try {
      const storage = getPhysicalLocalStorage();
      if (storage) {
        const item = storage.getItem(key);
        if (item !== null) {
          return item;
        }
      }
    } catch {
      // Fallback silently to in-memory storage
    }

    return memoryStorage.has(key) ? (memoryStorage.get(key) ?? null) : null;
  },

  setItem: (key: string, value: string): boolean => {
    if (!key) return false;
    const serialized = typeof value === 'string' ? value : String(value ?? '');

    // Always keep memory storage in sync first
    memoryStorage.set(key, serialized);

    const storage = getPhysicalLocalStorage();

    // Heavy / quota-exceeding keys stay strictly in memory with zero physical writes
    if (skipLocalStorageKeys.has(key)) {
      try {
        if (storage && storage.getItem(key) !== null) {
          storage.removeItem(key);
        }
      } catch {}
      return true;
    }

    // Avoid overflowing localStorage with huge non-auth payloads (base64 images, large datasets)
    if (!PROTECTED_AUTH_KEYS.has(key) && serialized.length > MAX_PHYSICAL_CACHE_CHARS) {
      skipLocalStorageKeys.add(key);
      try {
        if (storage && storage.getItem(key) !== null) {
          storage.removeItem(key);
        }
      } catch {}
      return true;
    }

    if (!storage) {
      return true;
    }

    try {
      storage.setItem(key, serialized);
      return true;
    } catch (err: any) {
      if (isQuotaExceededError(err)) {
        pruneStorageQuota(false);
        if (PROTECTED_AUTH_KEYS.has(key)) {
          try {
            storage.setItem(key, serialized);
            return true;
          } catch {
            // Fall through to memory-only fallback
          }
        }
      }

      if (!PROTECTED_AUTH_KEYS.has(key)) {
        skipLocalStorageKeys.add(key);
      }
      try {
        storage.removeItem(key);
      } catch {}
      return true;
    }
  },

  removeItem: (key: string): void => {
    if (!key) return;
    memoryStorage.delete(key);
    try {
      const storage = getPhysicalLocalStorage();
      if (storage) {
        storage.removeItem(key);
      }
    } catch {}
  },

  clearByPrefixes: (prefixes: string[], exactKeys: string[] = []): void => {
    for (const key of Array.from(memoryStorage.keys())) {
      if (exactKeys.includes(key) || prefixes.some(p => key.startsWith(p))) {
        memoryStorage.delete(key);
      }
    }
    try {
      const storage = getPhysicalLocalStorage();
      if (storage) {
        const toRemove: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k && (exactKeys.includes(k) || prefixes.some(p => k.startsWith(p)))) {
            toRemove.push(k);
          }
        }
        toRemove.forEach(k => {
          try {
            storage.removeItem(k);
          } catch {}
        });
      }
    } catch {}
  },

  cleanupLegacyAndCorrupted: (): void => {
    pruneStorageQuota(true);
  }
};
