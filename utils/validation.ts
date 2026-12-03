export const isBlank = (value: unknown): boolean => {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.length === 0;
  return false;
};

export const isValidEmail = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
};

export const isValidCPFDigits = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const digits = value.replace(/\D/g, '');
  return digits.length === 11;
};

export const isValidCNPJDigits = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const digits = value.replace(/\D/g, '');
  return digits.length === 14;
};

export const isValidCEPDigits = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const digits = value.replace(/\D/g, '');
  return digits.length === 8;
};

export const isPositiveNumber = (value: unknown): boolean => {
  if (value === null || value === undefined || value === '') return false;
  const num = Number(value);
  return Number.isFinite(num) && num > 0;
};

export interface RequiredFieldRule {
  key: string;
  label: string;
  value?: unknown;
  validator?: (value: unknown) => boolean;
  valid?: boolean;
}

export interface ValidationResult {
  missingKeys: Set<string>;
  errors: Set<string>;
  invalidFields: Set<string>;
  missingLabels: string[];
  isValid: boolean;
}

export const collectMissingFields = (rules: RequiredFieldRule[]): ValidationResult => {
  const missingKeys = new Set<string>();
  const missingLabels: string[] = [];

  for (const rule of rules) {
    const valid =
      typeof rule.valid === 'boolean'
        ? rule.valid
        : rule.validator
          ? rule.validator(rule.value)
          : !isBlank(rule.value);
    if (!valid) {
      missingKeys.add(rule.key);
      missingLabels.push(rule.label);
    }
  }

  return {
    missingKeys,
    errors: missingKeys,
    invalidFields: missingKeys,
    missingLabels,
    isValid: missingKeys.size === 0
  };
};
