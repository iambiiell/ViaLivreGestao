export const cnpjMask = (v: string) => v.replace(/\D/g, '').replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2').slice(0, 18);

export const cpfMask = (v: string) => {
    const clean = v.replace(/\D/g, '').slice(0, 11);
    return clean
        .replace(/(\d{3})(\d)/, '$1.$2')
        .replace(/(\d{3})(\d)/, '$1.$2')
        .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
};

export const cepMask = (v: string) => {
    const clean = v.replace(/\D/g, '').slice(0, 8);
    if (clean.length <= 5) return clean;
    return `${clean.slice(0, 5)}-${clean.slice(5, 8)}`;
};

export const phoneMask = (v: string) => {
    const clean = v.replace(/\D/g, '').slice(0, 11);
    if (clean.length <= 2) return clean;
    if (clean.length <= 6) return `(${clean.slice(0, 2)}) ${clean.slice(2)}`;
    if (clean.length <= 10) return `(${clean.slice(0, 2)}) ${clean.slice(2, 6)}-${clean.slice(6)}`;
    return `(${clean.slice(0, 2)}) ${clean.slice(2, 3)} ${clean.slice(3, 7)}-${clean.slice(7)}`;
};

export const currencyMask = (v: string) => {
    const clean = v.replace(/\D/g, '');
    if (!clean) return '';
    const number = (parseInt(clean) / 100).toFixed(2);
    const [int, decimal] = number.split('.');
    const formattedInt = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `R$ ${formattedInt},${decimal}`;
};

export interface IEStateRule {
    uf: string;
    name: string;
    pattern: string;
    lengths: number[];
    allowRuralPrefixP?: boolean;
}

export const BRAZIL_STATES_INFO: Array<{ uf: string; name: string }> = [
    { uf: 'AC', name: 'Acre' },
    { uf: 'AL', name: 'Alagoas' },
    { uf: 'AP', name: 'Amapá' },
    { uf: 'AM', name: 'Amazonas' },
    { uf: 'BA', name: 'Bahia' },
    { uf: 'CE', name: 'Ceará' },
    { uf: 'DF', name: 'Distrito Federal' },
    { uf: 'ES', name: 'Espírito Santo' },
    { uf: 'GO', name: 'Goiás' },
    { uf: 'MA', name: 'Maranhão' },
    { uf: 'MT', name: 'Mato Grosso' },
    { uf: 'MS', name: 'Mato Grosso do Sul' },
    { uf: 'MG', name: 'Minas Gerais' },
    { uf: 'PA', name: 'Pará' },
    { uf: 'PB', name: 'Paraíba' },
    { uf: 'PR', name: 'Paraná' },
    { uf: 'PE', name: 'Pernambuco' },
    { uf: 'PI', name: 'Piauí' },
    { uf: 'RJ', name: 'Rio de Janeiro' },
    { uf: 'RN', name: 'Rio Grande do Norte' },
    { uf: 'RS', name: 'Rio Grande do Sul' },
    { uf: 'RO', name: 'Rondônia' },
    { uf: 'RR', name: 'Roraima' },
    { uf: 'SC', name: 'Santa Catarina' },
    { uf: 'SP', name: 'São Paulo' },
    { uf: 'SE', name: 'Sergipe' },
    { uf: 'TO', name: 'Tocantins' },
];

export const IE_RULES_BY_UF: Record<string, IEStateRule> = {
    AC: { uf: 'AC', name: 'Acre', pattern: '00.000.000/000-00', lengths: [13] },
    AL: { uf: 'AL', name: 'Alagoas', pattern: '000000000', lengths: [9] },
    AP: { uf: 'AP', name: 'Amapá', pattern: '000000000', lengths: [9] },
    AM: { uf: 'AM', name: 'Amazonas', pattern: '00.000.000-0', lengths: [9] },
    BA: { uf: 'BA', name: 'Bahia', pattern: '0000000-00', lengths: [8, 9] },
    CE: { uf: 'CE', name: 'Ceará', pattern: '00000000-0', lengths: [9] },
    DF: { uf: 'DF', name: 'Distrito Federal', pattern: '00000000000-00', lengths: [13] },
    ES: { uf: 'ES', name: 'Espírito Santo', pattern: '000.000.00-0', lengths: [9] },
    GO: { uf: 'GO', name: 'Goiás', pattern: '00.000.000-0', lengths: [9] },
    MA: { uf: 'MA', name: 'Maranhão', pattern: '000000000', lengths: [9] },
    MT: { uf: 'MT', name: 'Mato Grosso', pattern: '0000000000-0', lengths: [11] },
    MS: { uf: 'MS', name: 'Mato Grosso do Sul', pattern: '00000000-0', lengths: [9] },
    MG: { uf: 'MG', name: 'Minas Gerais', pattern: '000.000.000/0000', lengths: [13] },
    PA: { uf: 'PA', name: 'Pará', pattern: '00-000000-0', lengths: [9] },
    PB: { uf: 'PB', name: 'Paraíba', pattern: '00000000-0', lengths: [9] },
    PR: { uf: 'PR', name: 'Paraná', pattern: '000.00000-00', lengths: [10] },
    PE: { uf: 'PE', name: 'Pernambuco', pattern: '0000000-00', lengths: [9, 14] },
    PI: { uf: 'PI', name: 'Piauí', pattern: '00000000-0', lengths: [9] },
    RJ: { uf: 'RJ', name: 'Rio de Janeiro', pattern: '00.000.00-0', lengths: [8] },
    RN: { uf: 'RN', name: 'Rio Grande do Norte', pattern: '00.000.000-0', lengths: [9, 10] },
    RS: { uf: 'RS', name: 'Rio Grande do Sul', pattern: '000/0000000', lengths: [10] },
    RO: { uf: 'RO', name: 'Rondônia', pattern: '0000000000000-0', lengths: [9, 14] },
    RR: { uf: 'RR', name: 'Roraima', pattern: '00000000-0', lengths: [9] },
    SC: { uf: 'SC', name: 'Santa Catarina', pattern: '000.000.000', lengths: [9] },
    SP: { uf: 'SP', name: 'São Paulo', pattern: '000.000.000.000', lengths: [12], allowRuralPrefixP: true },
    SE: { uf: 'SE', name: 'Sergipe', pattern: '00000000-0', lengths: [9] },
    TO: { uf: 'TO', name: 'Tocantins', pattern: '00.00.000000-0', lengths: [9, 11] },
};

const foldStateText = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

export const resolveBrazilianUF = (state?: string | null): string => {
    if (!state) return '';
    const trimmed = String(state).trim();
    if (!trimmed) return '';
    const folded = foldStateText(trimmed);
    if (IE_RULES_BY_UF[folded]) return folded;
    const match = BRAZIL_STATES_INFO.find(
        (st) => foldStateText(st.name) === folded || st.uf === folded
    );
    return match ? match.uf : '';
};

export const getIERuleByState = (state?: string | null): IEStateRule | null => {
    const uf = resolveBrazilianUF(state);
    return uf ? IE_RULES_BY_UF[uf] : null;
};

const applyDigitMask = (digits: string, pattern: string): string => {
    let out = '';
    let di = 0;
    for (let i = 0; i < pattern.length && di < digits.length; i++) {
        const ch = pattern[i];
        if (ch === '0') {
            out += digits[di++];
        } else {
            out += ch;
        }
    }
    return out;
};

export const ieMask = (v: string, state?: string | null): string => {
    if (!v) return '';
    const raw = String(v).trim();
    const upper = raw.toUpperCase();
    if (upper && 'ISENTO'.startsWith(upper) && /[A-Z]/.test(upper)) return upper;

    const uf = resolveBrazilianUF(state);
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
        if (uf === 'SP' && /^p/i.test(raw)) return 'P-';
        return '';
    }

    if (uf === 'SP' && /^p/i.test(raw)) {
        const spRuralDigits = digits.slice(0, 12);
        return `P-${applyDigitMask(spRuralDigits, '00000000.0/000')}`;
    }

    switch (uf) {
        case 'AC':
            return applyDigitMask(digits.slice(0, 13), '00.000.000/000-00');
        case 'AL':
        case 'AP':
        case 'MA':
            return digits.slice(0, 9);
        case 'AM':
        case 'GO':
            return applyDigitMask(digits.slice(0, 9), '00.000.000-0');
        case 'BA':
            return digits.length <= 8
                ? applyDigitMask(digits, '000000-00')
                : applyDigitMask(digits.slice(0, 9), '0000000-00');
        case 'CE':
        case 'MS':
        case 'PB':
        case 'PI':
        case 'RR':
        case 'SE':
            return applyDigitMask(digits.slice(0, 9), '00000000-0');
        case 'DF':
            return applyDigitMask(digits.slice(0, 13), '00000000000-00');
        case 'ES':
            return applyDigitMask(digits.slice(0, 9), '000.000.00-0');
        case 'MT':
            return applyDigitMask(digits.slice(0, 11), '0000000000-0');
        case 'MG':
            return applyDigitMask(digits.slice(0, 13), '000.000.000/0000');
        case 'PA':
            return applyDigitMask(digits.slice(0, 9), '00-000000-0');
        case 'PR':
            return applyDigitMask(digits.slice(0, 10), '000.00000-00');
        case 'PE':
            return digits.length <= 9
                ? applyDigitMask(digits, '0000000-00')
                : applyDigitMask(digits.slice(0, 14), '00.0.000.0000000-0');
        case 'RJ':
            return applyDigitMask(digits.slice(0, 8), '00.000.00-0');
        case 'RN':
            return digits.length <= 9
                ? applyDigitMask(digits, '00.000.000-0')
                : applyDigitMask(digits.slice(0, 10), '00.0.000.000-0');
        case 'RS':
            return applyDigitMask(digits.slice(0, 10), '000/0000000');
        case 'RO':
            return digits.length <= 9
                ? applyDigitMask(digits, '000.00000-0')
                : applyDigitMask(digits.slice(0, 14), '0000000000000-0');
        case 'SC':
            return applyDigitMask(digits.slice(0, 9), '000.000.000');
        case 'SP':
            return applyDigitMask(digits.slice(0, 12), '000.000.000.000');
        case 'TO':
            return digits.length <= 9
                ? applyDigitMask(digits, '00000000-0')
                : applyDigitMask(digits.slice(0, 11), '00.00.000000-0');
        default:
            // Sem estado informado: permite até 14 dígitos sem impor máscara fixa de outro estado
            return digits.slice(0, 14);
    }
};

export const validateIEByState = (value: string | undefined | null, state?: string | null): { valid: boolean; message?: string } => {
    const raw = (value || '').trim();
    if (!raw || /^isento$/i.test(raw)) return { valid: true };
    const rule = getIERuleByState(state);
    const digits = raw.replace(/\D/g, '');
    if (!rule) {
        return digits.length >= 6 && digits.length <= 14
            ? { valid: true }
            : { valid: false, message: 'Inscrição Estadual deve conter entre 6 e 14 dígitos.' };
    }
    if (!rule.lengths.includes(digits.length)) {
        const expected = rule.lengths.join(' ou ');
        return {
            valid: false,
            message: `Inscrição Estadual de ${rule.uf} deve ter ${expected} dígitos (ex.: ${rule.pattern}) ou ser ISENTO.`
        };
    }
    return { valid: true };
};


export const validateCPF = (cpf: string): boolean => {
    const cleanCPF = cpf.replace(/\D/g, '');
    if (cleanCPF.length !== 11 || /^(\d)\1+$/.test(cleanCPF)) return false;
    
    let sum = 0;
    let remainder;
    
    for (let i = 1; i <= 9; i++) sum = sum + parseInt(cleanCPF.substring(i - 1, i)) * (11 - i);
    remainder = (sum * 10) % 11;
    if (remainder === 10 || remainder === 11) remainder = 0;
    if (remainder !== parseInt(cleanCPF.substring(9, 10))) return false;
    
    sum = 0;
    for (let i = 1; i <= 10; i++) sum = sum + parseInt(cleanCPF.substring(i - 1, i)) * (12 - i);
    remainder = (sum * 10) % 11;
    if (remainder === 10 || remainder === 11) remainder = 0;
    if (remainder !== parseInt(cleanCPF.substring(10, 11))) return false;
    
    return true;
};
