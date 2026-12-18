import React, { useState, useMemo, useRef } from 'react';
import { Company, User, TicketBooth } from '../types';
import { Plus, Pencil, Trash2, X, Building2, Phone, Mail, Loader2, MapPin, Save, Search, Ticket, UserCheck, ShieldCheck, Upload, Image as ImageIcon, Copy } from 'lucide-react';
import { fetchAddress } from '../services/cep';
import { cnpjMask, phoneMask, cepMask, ieMask, BRAZIL_STATES_INFO, getIERuleByState, resolveBrazilianUF, validateIEByState } from '../utils/masks';
import { collectMissingFields, isValidCEPDigits, isValidCNPJDigits, isValidEmail } from '../utils/validation';
import { motion, AnimatePresence } from 'framer-motion';
import { QuickStatusFilterBar } from './QuickStatusFilterBar';
import { QuickStatusFilter, isCompanyActive, isBoothActive, matchesQuickStatus } from '../utils/statusFilter';
import { matchesNormalizedSearch, buildSearchText } from '../utils/search';
import { SearchableSelect } from './SearchableSelect';

interface CompanyManagerProps {
  companies: Company[];
  ticketBooths: TicketBooth[];
  currentUser: User | null;
  users?: User[];
  onAddCompany: (company: Company) => void;
  onUpdateCompany: (company: Company) => void;
  onDeleteCompany: (id: string) => void;
  onAddBooth: (booth: TicketBooth) => void;
  onUpdateBooth: (booth: TicketBooth) => void;
  onDeleteBooth: (id: string) => void;
  addToast: (message: string, type?: 'success' | 'error' | 'warning') => void;
}

const CompanyManager: React.FC<CompanyManagerProps> = ({ 
    companies = [], 
    ticketBooths = [],
    users = [],
    onAddCompany, 
    onUpdateCompany, 
    onDeleteCompany, 
    onAddBooth,
    onUpdateBooth,
    onDeleteBooth,
    addToast 
}) => {
  const [activeTab, setActiveTab] = useState<'COMPANIES' | 'BOOTHS'>('COMPANIES');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isLoadingCep, setIsLoadingCep] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>('ALL');
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  
  const [formData, setFormData] = useState<Partial<Company>>({ 
    active: true, name: '', razao_social: '', nome_fantasia: '', cnpj: '', ie: '', cep: '', contact_email: '', contact_phone: '', logo_url: ''
  });

  const [boothData, setBoothData] = useState<Partial<TicketBooth>>({
    active: true, name: '', cnpj: '', cep: '', address_street: '', address_number: '', address_neighborhood: '',
    address_city: '', address_state: '', address_complement: '', phone: '', email: '', booth_manager: ''
  });

  const statusCounts = useMemo(() => {
    if (activeTab === 'COMPANIES') {
      const list = companies || [];
      const active = list.filter(isCompanyActive).length;
      return { all: list.length, active, inactive: list.length - active };
    }
    const list = ticketBooths || [];
    const active = list.filter(isBoothActive).length;
    return { all: list.length, active, inactive: list.length - active };
  }, [activeTab, companies, ticketBooths]);

  const filteredCompanies = useMemo(() => {
    return (companies || [])
      .filter(c =>
        matchesQuickStatus(isCompanyActive(c), statusFilter) &&
        matchesNormalizedSearch(
          searchTerm,
          c.nome_fantasia,
          c.name,
          c.razao_social,
          c.cnpj,
          c.ie,
          c.address_city,
          c.address_state,
          c.contact_phone,
          c.contact_email,
          c.cep
        )
      )
      .sort((a, b) => (a.nome_fantasia || a.name || '').localeCompare(b.nome_fantasia || b.name || ''));
  }, [companies, searchTerm, statusFilter]);

  const managerCollaborators = useMemo(() => {
    return (users || []).filter(u =>
      u.job_title && matchesNormalizedSearch('gerente', u.job_title)
    );
  }, [users]);

  const filteredBooths = useMemo(() => {
    return (ticketBooths || [])
        .filter(b =>
          matchesQuickStatus(isBoothActive(b), statusFilter) &&
          matchesNormalizedSearch(
            searchTerm,
            b.name,
            b.cnpj,
            b.address_city,
            b.address_state,
            b.address_street,
            b.phone,
            b.email,
            b.booth_manager,
            b.cep
          )
        )
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [ticketBooths, searchTerm, statusFilter]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      addToast("Por favor, selecione um arquivo de imagem válido (PNG, JPG, SVG ou WebP).", "error");
      return;
    }

    if (file.size > 3 * 1024 * 1024) {
      addToast("A logo deve ter tamanho máximo de 3MB.", "warning");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      if (base64) {
        setFormData(prev => ({ ...prev, logo_url: base64 }));
        addToast("Logo carregada com sucesso!", "success");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOpenModal = (item?: Company | TicketBooth) => {
    setErrors(new Set());
    setFormError(null);
    if (activeTab === 'COMPANIES') {
        if (item) {
            const comp = item as Company;
            const resolvedUf = resolveBrazilianUF(comp.address_state || (comp as any).uf || (comp as any).state);
            setEditingId(item.id);
            setFormData({
                ...comp,
                address_state: resolvedUf || comp.address_state || '',
                ie: comp.ie ? ieMask(comp.ie, resolvedUf || comp.address_state) : '',
                logo_url: comp.logo_url || ''
            });
        } else {
            setEditingId(null);
            setFormData({ 
                active: true, name: '', razao_social: '', nome_fantasia: '', cnpj: '', ie: '', cep: '', 
                address_street: '', address_number: '', address_neighborhood: '', 
                address_city: '', address_state: '', address_complement: '',
                contact_email: '', contact_phone: '', logo_url: ''
            });
        }
    } else {
        if (item) {
            setEditingId(item.id);
            setBoothData({ ...item as TicketBooth });
        } else {
            setEditingId(null);
            setBoothData({
                active: true, name: '', cnpj: '', phone: '', email: '', cep: '',
                address_street: '', address_number: '', address_neighborhood: '',
                address_city: '', address_state: '', address_complement: '',
                booth_manager: '', company_id: companies.length > 0 ? companies[0].id : undefined
            });
        }
    }
    setIsModalOpen(true);
  };

  const buildCopySuffix = (value?: string) => {
    const trimmed = (value || '').trim();
    if (!trimmed) return '';
    return /\(c[oó]pia(?:\s+\d+)?\)$/i.test(trimmed) ? trimmed : `${trimmed} (Cópia)`;
  };

  const handleDuplicateCompany = (company: Company) => {
    const raw = company as any;
    const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...rest } = raw;
    const baseFantasy = (company.nome_fantasia || company.name || raw.trade_name || '').trim();
    const baseRazao = (company.razao_social || raw.corporate_name || baseFantasy).trim();
    const duplicatedFantasy = buildCopySuffix(baseFantasy);
    const duplicatedRazao = buildCopySuffix(baseRazao);

    setErrors(new Set());
    setFormError(null);
    setDeletingId(null);
    setEditingId(null);
    setActiveTab('COMPANIES');
    setFormData({
      ...rest,
      active: company.active !== undefined ? company.active : true,
      name: duplicatedFantasy,
      nome_fantasia: duplicatedFantasy,
      razao_social: duplicatedRazao,
      cnpj: company.cnpj || '',
      ie: company.ie || '',
      cep: company.cep || raw.address_zip_code || '',
      address_street: company.address_street || raw.logradouro || '',
      address_number: company.address_number || raw.numero || '',
      address_neighborhood: company.address_neighborhood || raw.bairro || '',
      address_city: company.address_city || raw.cidade || raw.city || '',
      address_state: company.address_state || raw.uf || raw.state || '',
      address_complement: company.address_complement || raw.complemento || '',
      contact_email: company.contact_email || raw.email || '',
      contact_phone: company.contact_phone || raw.phone || raw.telefone || '',
      logo_url: company.logo_url || ''
    });
    setIsModalOpen(true);
    addToast('Dados da empresa duplicados. Revise e salve o novo cadastro.', 'warning');
  };

  const handleDuplicateBooth = (booth: TicketBooth) => {
    const raw = booth as any;
    const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...rest } = raw;
    const duplicatedName = buildCopySuffix(booth.name);

    setErrors(new Set());
    setFormError(null);
    setDeletingId(null);
    setEditingId(null);
    setActiveTab('BOOTHS');
    setBoothData({
      ...rest,
      active: booth.active !== undefined ? booth.active : true,
      name: duplicatedName,
      company_id: booth.company_id || (companies.length > 0 ? companies[0].id : undefined)
    });
    setIsModalOpen(true);
    addToast('Dados do guichê duplicados. Revise e salve o novo cadastro.', 'warning');
  };

  const handleCepChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = cepMask(e.target.value);
    if (activeTab === 'COMPANIES') setFormData(prev => ({ ...prev, cep: val }));
    else setBoothData(prev => ({ ...prev, cep: val })); 
    
    const clean = val.replace(/\D/g, '');
    if (clean.length === 8) {
        setIsLoadingCep(true);
        try {
            const data = await fetchAddress(clean);
            if (data) {
                const resolvedUf = resolveBrazilianUF(data.addressState) || data.addressState;
                const updates = { 
                    address_street: data.addressStreet, 
                    address_neighborhood: data.addressNeighborhood, 
                    address_city: data.addressCity, 
                    address_state: resolvedUf 
                };
                if (activeTab === 'COMPANIES') {
                    setFormData(prev => ({
                        ...prev,
                        ...updates,
                        ie: prev.ie ? ieMask(prev.ie, resolvedUf) : prev.ie
                    }));
                } else {
                    setBoothData(prev => ({ ...prev, ...updates }));
                }
            }
        } finally {
            setIsLoadingCep(false);
        }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (activeTab === 'COMPANIES') {
        const ieValidation = validateIEByState(formData.ie, formData.address_state);
        const result = collectMissingFields([
            { key: 'razao_social', label: 'Razão Social', valid: !!formData.razao_social?.trim() },
            { key: 'nome_fantasia', label: 'Nome Fantasia', valid: !!formData.nome_fantasia?.trim() },
            { key: 'cnpj', label: 'CNPJ válido (14 dígitos)', valid: isValidCNPJDigits(formData.cnpj) },
            ...(formData.ie?.trim() ? [{ key: 'ie', label: ieValidation.message || 'Inscrição Estadual inválida', valid: ieValidation.valid }] : []),
            { key: 'contact_phone', label: 'Telefone', valid: (formData.contact_phone || '').replace(/\D/g, '').length >= 8 },
            { key: 'contact_email', label: 'Email Operacional válido', valid: isValidEmail(formData.contact_email) },
            { key: 'cep', label: 'CEP válido (8 dígitos)', valid: isValidCEPDigits(formData.cep) },
            { key: 'address_number', label: 'Número do endereço', valid: !!formData.address_number?.trim() },
        ]);

        if (!result.isValid) {
            setErrors(result.errors);
            const msg = `Preencha corretamente os campos obrigatórios: ${result.missingLabels.join(', ')}.`;
            setFormError(msg);
            addToast(msg, "error");
            return;
        }

        setErrors(new Set());
        setFormError(null);

        const trimmedRazao = formData.razao_social?.trim() || '';
        const trimmedFantasia = formData.nome_fantasia?.trim() || '';
        const trimmedEmail = formData.contact_email?.trim() || '';
        const trimmedPhone = formData.contact_phone?.trim() || '';
        const trimmedCep = formData.cep?.trim() || '';
        const trimmedStreet = formData.address_street?.trim() || '';
        const trimmedNumber = formData.address_number?.trim() || '';
        const trimmedNeighborhood = formData.address_neighborhood?.trim() || '';
        const trimmedCity = formData.address_city?.trim() || '';
        const trimmedState = formData.address_state?.trim() || '';
        const trimmedComplement = formData.address_complement?.trim() || '';

        const companyData = {
            ...formData,
            active: formData.active !== false,
            razao_social: trimmedRazao,
            nome_fantasia: trimmedFantasia,
            name: trimmedFantasia || trimmedRazao,
            trade_name: trimmedFantasia,
            corporate_name: trimmedRazao,
            contact_email: trimmedEmail,
            email: trimmedEmail,
            contact_phone: trimmedPhone,
            phone: trimmedPhone,
            telefone: trimmedPhone,
            cep: trimmedCep,
            address_zip_code: trimmedCep,
            zip: trimmedCep,
            zip_code: trimmedCep,
            address_street: trimmedStreet,
            logradouro: trimmedStreet,
            address_number: trimmedNumber,
            numero: trimmedNumber,
            address_neighborhood: trimmedNeighborhood,
            bairro: trimmedNeighborhood,
            address_city: trimmedCity,
            cidade: trimmedCity,
            city: trimmedCity,
            address_state: trimmedState,
            uf: trimmedState,
            state: trimmedState,
            address_complement: trimmedComplement,
            complemento: trimmedComplement,
        } as Company;

        if (editingId) onUpdateCompany({ ...companyData, id: editingId });
        else onAddCompany(companyData);
    } else {
        const result = collectMissingFields([
            { key: 'name', label: 'Nome do Guichê', valid: !!boothData.name?.trim() },
            ...(companies.length > 0 ? [{ key: 'company_id', label: 'Empresa Vinculada', valid: !!boothData.company_id }] : []),
            { key: 'cnpj', label: 'CNPJ válido (14 dígitos)', valid: isValidCNPJDigits(boothData.cnpj) },
            { key: 'phone', label: 'Telefone', valid: (boothData.phone || '').replace(/\D/g, '').length >= 8 },
            { key: 'email', label: 'Email de Venda válido', valid: isValidEmail(boothData.email) },
            { key: 'cep', label: 'CEP válido (8 dígitos)', valid: isValidCEPDigits(boothData.cep) },
            { key: 'address_number', label: 'Número do endereço', valid: !!boothData.address_number?.trim() },
        ]);

        if (!result.isValid) {
            setErrors(result.errors);
            const msg = `Preencha corretamente os campos obrigatórios: ${result.missingLabels.join(', ')}.`;
            setFormError(msg);
            addToast(msg, "error");
            return;
        }

        setErrors(new Set());
        setFormError(null);

        const cleanBoothData = {
            ...boothData,
            active: boothData.active !== false,
            name: boothData.name?.trim() || '',
            email: boothData.email?.trim() || '',
            phone: boothData.phone?.trim() || '',
            address_number: boothData.address_number?.trim() || '',
        };

        if (editingId) onUpdateBooth({ ...cleanBoothData, id: editingId } as TicketBooth);
        else onAddBooth(cleanBoothData as TicketBooth);
    }
    
    setIsModalOpen(false);
  };

  const inputClass = (field: string) => `w-full px-5 py-4 border-2 rounded-2xl font-bold bg-slate-50 dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 outline-none transition-all ${errors.has(field) ? 'border-red-500 animate-shake' : 'border-slate-100 dark:border-zinc-800 focus:border-blue-500'}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-zinc-900 p-8 rounded-[2.5rem] shadow-sm border border-slate-100 dark:border-zinc-800 transition-colors gap-6">
        <div className="flex-1 w-full">
            <div className="flex items-center gap-8 mb-6">
                <button 
                    onClick={() => setActiveTab('COMPANIES')}
                    className={`text-2xl font-black uppercase italic transition-all ${activeTab === 'COMPANIES' ? 'text-slate-900 dark:text-white scale-105 underline underline-offset-8 decoration-yellow-400' : 'text-slate-300 dark:text-zinc-700 hover:text-slate-500'}`}
                >
                    Empresas
                </button>
                <button 
                    onClick={() => setActiveTab('BOOTHS')}
                    className={`text-2xl font-black uppercase italic transition-all ${activeTab === 'BOOTHS' ? 'text-slate-900 dark:text-white scale-105 underline underline-offset-8 decoration-yellow-400' : 'text-slate-300 dark:text-zinc-700 hover:text-slate-500'}`}
                >
                    Guichês de Venda
                </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="absolute left-4 top-4 text-slate-400" size={18} />
                  <input 
                      type="text" 
                      placeholder={activeTab === 'COMPANIES' ? "Pesquisar por nome ou CNPJ..." : "Pesquisar guichês..."}
                      className="w-full pl-12 pr-4 py-4 rounded-2xl bg-slate-50 dark:bg-zinc-800 border-none text-[10px] font-black outline-none dark:text-zinc-300 shadow-inner transition-all"
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                  />
              </div>
              <QuickStatusFilterBar value={statusFilter} onChange={setStatusFilter} counts={statusCounts} compact />
            </div>
        </div>
        <button onClick={() => handleOpenModal()} className="bg-slate-900 dark:bg-yellow-400 text-white dark:text-slate-900 px-8 py-4 rounded-2xl font-black uppercase text-[10px] tracking-widest flex items-center gap-2 shadow-xl hover:bg-slate-800 transition-all">
            <Plus size={20} /> {activeTab === 'COMPANIES' ? 'Nova Empresa' : 'Novo Guichê'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {activeTab === 'COMPANIES' ? filteredCompanies.map(company => (
            <CompanyCard key={company.id} company={company} onDuplicate={() => handleDuplicateCompany(company)} onEdit={() => handleOpenModal(company)} onDelete={() => onDeleteCompany(company.id)} isDeleting={deletingId === company.id} setDeletingId={setDeletingId} />
        )) : filteredBooths.map(booth => (
            <BoothCard key={booth.id} booth={booth} onDuplicate={() => handleDuplicateBooth(booth)} onEdit={() => handleOpenModal(booth)} onDelete={() => onDeleteBooth(booth.id)} isDeleting={deletingId === booth.id} setDeletingId={setDeletingId} />
        ))}
      </div>

      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-2 sm:p-4 lg:p-6">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setIsModalOpen(false)} className="absolute inset-0 bg-slate-900/60 dark:bg-black/80 backdrop-blur-md" />
            <motion.div initial={{ opacity: 0, scale: 0.9, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 20 }} className="bg-white dark:bg-zinc-950 w-full max-w-5xl rounded-[3rem] shadow-2xl flex flex-col max-h-[92vh] border dark:border-zinc-800 overflow-hidden relative z-10 transition-colors">
              <div className="p-8 border-b dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex justify-between items-center transition-colors">
                  <h3 className="text-xl font-black text-slate-900 dark:text-zinc-100 uppercase italic leading-none">
                    {editingId ? (activeTab === 'COMPANIES' ? 'Editar Empresa' : 'Editar Guichê') : (activeTab === 'COMPANIES' ? 'Nova Empresa' : 'Novo Guichê')}
                  </h3>
                  <button onClick={() => setIsModalOpen(false)} className="text-slate-400 dark:text-zinc-500 hover:rotate-90 transition-transform"><X size={32} /></button>
              </div>
              <form noValidate onSubmit={handleSubmit} className="p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1 bg-white dark:bg-zinc-950 transition-colors">
                {formError && (
                  <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border-2 border-red-400 text-red-700 dark:text-red-300 text-xs font-bold">
                    {formError}
                  </div>
                )}
                {activeTab === 'COMPANIES' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Logo da Empresa */}
                    <div className="col-span-full bg-slate-50 dark:bg-zinc-900/60 p-5 rounded-3xl border-2 border-dashed border-slate-200 dark:border-zinc-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ImageIcon size={18} className="text-amber-500" />
                          <div>
                            <label className="block text-[11px] font-black uppercase text-slate-800 dark:text-zinc-200">
                              Logo da Empresa
                            </label>
                            <span className="text-[10px] text-slate-400 font-medium">
                              Será exibida no cartaz e na exportação da grade horária
                            </span>
                          </div>
                        </div>
                        {formData.logo_url && (
                          <button
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, logo_url: '' }))}
                            className="text-[10px] font-black uppercase text-red-500 hover:text-red-700 flex items-center gap-1 hover:underline"
                          >
                            <Trash2 size={13} />
                            Remover Logo
                          </button>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        {formData.logo_url ? (
                          <div className="w-24 h-24 bg-white rounded-2xl p-2 border-2 border-slate-200 dark:border-zinc-700 shadow-sm flex items-center justify-center shrink-0 overflow-hidden relative group">
                            <img
                              src={formData.logo_url}
                              alt="Prévia da Logo"
                              className="w-full h-full object-contain"
                              referrerPolicy="no-referrer"
                            />
                            <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity rounded-xl">
                              <button
                                type="button"
                                onClick={() => logoFileInputRef.current?.click()}
                                className="text-[9px] font-black uppercase text-white bg-amber-500 px-2 py-1 rounded shadow"
                              >
                                Trocar
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            onClick={() => logoFileInputRef.current?.click()}
                            className="w-24 h-24 rounded-2xl bg-white dark:bg-zinc-900 border-2 border-dashed border-slate-300 dark:border-zinc-700 flex flex-col items-center justify-center text-slate-400 hover:border-amber-400 hover:text-amber-500 cursor-pointer transition-all shrink-0 p-2 text-center group"
                            title="Clique para carregar imagem"
                          >
                            <Upload size={22} className="group-hover:scale-110 transition-transform mb-1 text-slate-400 group-hover:text-amber-500" />
                            <span className="text-[9px] font-black uppercase leading-tight">Carregar Logo</span>
                          </div>
                        )}

                        <div className="flex-1 w-full space-y-2">
                          <input
                            ref={logoFileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleLogoUpload}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => logoFileInputRef.current?.click()}
                            className="px-4 py-2 bg-slate-900 dark:bg-zinc-800 hover:bg-slate-800 text-white rounded-xl text-[10px] font-black uppercase flex items-center gap-2 border border-slate-700 transition-all shadow-sm"
                          >
                            <Upload size={14} className="text-amber-400" />
                            Selecionar Arquivo (PNG, JPG, SVG)
                          </button>
                          <input
                            type="url"
                            placeholder="Ou cole a URL da imagem (https://...)"
                            value={
                              formData.logo_url?.startsWith('data:') || formData.logo_url?.includes('/api/media/')
                                ? ''
                                : (formData.logo_url || '')
                            }
                            onChange={(e) => setFormData(prev => ({ ...prev, logo_url: e.target.value }))}
                            className="w-full px-4 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-800 dark:text-zinc-200 outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="col-span-full flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-zinc-900 px-5 py-4 rounded-2xl border border-slate-100 dark:border-zinc-800">
                        <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400">Status do Cadastro</span>
                        <div className="inline-flex rounded-xl bg-white dark:bg-zinc-950 p-1 border border-slate-200 dark:border-zinc-800">
                            <button
                                type="button"
                                onClick={() => setFormData({ ...formData, active: true })}
                                className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${formData.active !== false ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
                            >
                                Ativa
                            </button>
                            <button
                                type="button"
                                onClick={() => setFormData({ ...formData, active: false })}
                                className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${formData.active === false ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
                            >
                                Inativa
                            </button>
                        </div>
                    </div>

                    <div className="col-span-full">
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Razão Social *</label>
                        <input className={inputClass('razao_social')} value={formData.razao_social || ''} onChange={e => setFormData({...formData, razao_social: e.target.value})} />
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Nome Fantasia *</label>
                        <input className={inputClass('nome_fantasia')} value={formData.nome_fantasia || ''} onChange={e => setFormData({...formData, nome_fantasia: e.target.value})} />
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">CNPJ *</label>
                        <input className={inputClass('cnpj')} value={formData.cnpj || ''} onChange={e => setFormData({...formData, cnpj: cnpjMask(e.target.value)})} />
                    </div>
                    <div>
                        <div className="flex items-center justify-between mb-1 ml-2 mr-1">
                            <label className="block text-[10px] font-black text-slate-400 uppercase">
                                Inscrição Estadual {(() => { const r = getIERuleByState(formData.address_state); return r ? `(${r.uf})` : ''; })()}
                            </label>
                            <button
                                type="button"
                                onClick={() => setFormData(prev => ({
                                    ...prev,
                                    ie: prev.ie?.toUpperCase() === 'ISENTO' ? '' : 'ISENTO'
                                }))}
                                className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border transition-colors ${
                                    formData.ie?.toUpperCase() === 'ISENTO'
                                        ? 'bg-amber-400 border-amber-500 text-slate-900'
                                        : 'bg-slate-100 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-500 dark:text-zinc-400 hover:border-amber-400'
                                }`}
                            >
                                Isento
                            </button>
                        </div>
                        <input
                            className={inputClass('ie')}
                            value={formData.ie || ''}
                            placeholder={(() => {
                                const rule = getIERuleByState(formData.address_state);
                                return rule ? rule.pattern : 'Selecione o Estado ou digite ISENTO';
                            })()}
                            onChange={e => setFormData({ ...formData, ie: ieMask(e.target.value, formData.address_state) })}
                        />
                        {(() => {
                            const rule = getIERuleByState(formData.address_state);
                            if (rule) {
                                return (
                                    <p className="mt-1 ml-2 text-[9px] font-bold text-slate-400 dark:text-zinc-500">
                                        Padrão {rule.uf}: {rule.pattern} ({rule.lengths.join(' ou ')} dígitos){rule.allowRuralPrefixP ? ' ou P-00000000.0/000' : ''}
                                    </p>
                                );
                            }
                            return (
                                <p className="mt-1 ml-2 text-[9px] font-bold text-amber-600/80 dark:text-amber-400/80">
                                    Informe o Estado (UF) abaixo para aplicar a máscara estadual automaticamente.
                                </p>
                            );
                        })()}
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Telefone *</label>
                        <input className={inputClass('contact_phone')} value={formData.contact_phone || ''} onChange={e => setFormData({...formData, contact_phone: phoneMask(e.target.value)})} />
                    </div>
                    <div className="col-span-full">
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Email Operacional *</label>
                        <input className={inputClass('contact_email')} value={formData.contact_email || ''} onChange={e => setFormData({...formData, contact_email: e.target.value})} />
                    </div>
                    <div className="col-span-full border-t border-slate-100 dark:border-zinc-800 pt-4">
                        <p className="text-[9px] font-black uppercase text-slate-400 mb-4 ml-2">Endereço da Empresa</p>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="relative">
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">CEP *</label>
                                <input className={inputClass('cep')} value={formData.cep || ''} onChange={handleCepChange} placeholder="00.000-000" />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Logradouro</label>
                                <input className={inputClass('address_street')} value={formData.address_street || ''} onChange={e => setFormData({...formData, address_street: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Número *</label>
                                <input className={inputClass('address_number')} value={formData.address_number || ''} onChange={e => setFormData({...formData, address_number: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Bairro</label>
                                <input className={inputClass('address_neighborhood')} value={formData.address_neighborhood || ''} onChange={e => setFormData({...formData, address_neighborhood: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Cidade</label>
                                <input className={inputClass('address_city')} value={formData.address_city || ''} onChange={e => setFormData({...formData, address_city: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Estado</label>
                                <SearchableSelect
                                    value={resolveBrazilianUF(formData.address_state) || ''}
                                    onChange={(uf) => {
                                        setFormData(prev => ({
                                            ...prev,
                                            address_state: uf,
                                            ie: prev.ie ? ieMask(prev.ie, uf) : prev.ie
                                        }));
                                    }}
                                    buttonClassName={inputClass('address_state')}
                                    placeholder="Selecione o Estado (UF)"
                                    emptyOptionLabel="Sem Estado selecionado"
                                    searchPlaceholder="Pesquisar estado por UF ou nome..."
                                    allowClear
                                    options={BRAZIL_STATES_INFO.map(st => ({
                                        value: st.uf,
                                        label: `${st.uf} - ${st.name}`,
                                        sublabel: `Padrão IE: ${getIERuleByState(st.uf)?.pattern || ''}`,
                                        searchText: `${st.uf} ${st.name}`
                                    }))}
                                />
                            </div>
                            <div className="col-span-full hidden">
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Complemento</label>
                                <input className={inputClass('address_complement')} value={formData.address_complement || ''} onChange={e => setFormData({...formData, address_complement: e.target.value})} />
                            </div>
                        </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="col-span-full flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-zinc-900 px-5 py-4 rounded-2xl border border-slate-100 dark:border-zinc-800">
                        <span className="text-[10px] font-black uppercase text-slate-500 dark:text-zinc-400">Status do Guichê</span>
                        <div className="inline-flex rounded-xl bg-white dark:bg-zinc-950 p-1 border border-slate-200 dark:border-zinc-800">
                            <button
                                type="button"
                                onClick={() => setBoothData({ ...boothData, active: true })}
                                className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${boothData.active !== false ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
                            >
                                Ativo
                            </button>
                            <button
                                type="button"
                                onClick={() => setBoothData({ ...boothData, active: false })}
                                className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${boothData.active === false ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-500 dark:text-zinc-400'}`}
                            >
                                Inativo
                            </button>
                        </div>
                    </div>

                    <div className="col-span-full">
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Nome do Guichê *</label>
                        <input className={inputClass('name')} value={boothData.name || ''} onChange={e => setBoothData({...boothData, name: e.target.value})} />
                    </div>
                    <div className="col-span-full">
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Empresa Vinculada {companies.length > 0 ? '*' : ''}</label>
                        <SearchableSelect
                          value={boothData.company_id || ''}
                          onChange={(val) => setBoothData({ ...boothData, company_id: val })}
                          buttonClassName={inputClass('company_id')}
                          placeholder="Selecione uma Empresa"
                          emptyOptionLabel="Selecione uma Empresa"
                          searchPlaceholder="Pesquisar empresa por nome, razão social ou CNPJ..."
                          allowClear
                          options={companies.map((c) => ({
                            value: c.id,
                            label: c.nome_fantasia || c.name || c.razao_social || 'Sem nome',
                            sublabel: [c.razao_social, c.cnpj].filter(Boolean).join(' • ') || undefined,
                            searchText: buildSearchText(c.nome_fantasia, c.name, c.razao_social, c.cnpj, c.address_city, c.address_state)
                          }))}
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">CNPJ do Guichê *</label>
                        <input className={inputClass('cnpj')} value={boothData.cnpj || ''} onChange={e => setBoothData({...boothData, cnpj: cnpjMask(e.target.value)})} placeholder="00.000.000/0000-00"/>
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Gerente Responsável</label>
                        <SearchableSelect
                          value={boothData.booth_manager || ''}
                          onChange={(val) => setBoothData({ ...boothData, booth_manager: val })}
                          buttonClassName={inputClass('booth_manager')}
                          placeholder="Selecione um Gerente..."
                          emptyOptionLabel="Nenhum gerente selecionado"
                          searchPlaceholder="Pesquisar gerente por nome, CPF ou matrícula..."
                          allowClear
                          options={managerCollaborators.map((m) => ({
                            value: m.full_name || m.name || '',
                            label: `${m.full_name || m.name || ''}${m.job_title ? ` (${m.job_title})` : ''}`,
                            sublabel: [m.cpf ? `CPF: ${m.cpf}` : '', m.registration_id ? `Mat: ${m.registration_id}` : '', m.email].filter(Boolean).join(' • ') || undefined,
                            searchText: buildSearchText(m.full_name, m.name, m.job_title, m.cpf, m.registration_id, m.email, m.phone)
                          }))}
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Telefone *</label>
                        <input className={inputClass('phone')} value={boothData.phone || ''} onChange={e => setBoothData({...boothData, phone: phoneMask(e.target.value)})} />
                    </div>
                    <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Email de Venda *</label>
                        <input className={inputClass('email')} value={boothData.email || ''} onChange={e => setBoothData({...boothData, email: e.target.value})} />
                    </div>
                    <div className="col-span-full border-t border-slate-100 dark:border-zinc-800 pt-4">
                        <p className="text-[9px] font-black uppercase text-slate-400 mb-4 ml-2">Endereço da Agência</p>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="relative">
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">CEP *</label>
                                <input className={inputClass('cep')} value={boothData.cep || ''} onChange={handleCepChange} placeholder="00.000-000" />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Logradouro</label>
                                <input className={inputClass('address_street')} value={boothData.address_street || ''} onChange={e => setBoothData({...boothData, address_street: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Número *</label>
                                <input className={inputClass('address_number')} value={boothData.address_number || ''} onChange={e => setBoothData({...boothData, address_number: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Bairro</label>
                                <input className={inputClass('address_neighborhood')} value={boothData.address_neighborhood || ''} onChange={e => setBoothData({...boothData, address_neighborhood: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Cidade</label>
                                <input className={inputClass('address_city')} value={boothData.address_city || ''} onChange={e => setBoothData({...boothData, address_city: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Estado</label>
                                <input className={inputClass('address_state')} value={boothData.address_state || ''} onChange={e => setBoothData({...boothData, address_state: e.target.value})} />
                            </div>
                            <div className="col-span-full hidden">
                                <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Complemento</label>
                                <input className={inputClass('address_complement')} value={boothData.address_complement || ''} onChange={e => setBoothData({...boothData, address_complement: e.target.value})} />
                            </div>
                        </div>
                    </div>
                  </div>
                )}

                <div className="p-8 border-t dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 flex gap-4 transition-colors">
                    <button type="button" onClick={() => setIsModalOpen(false)} className="flex-1 py-4 text-slate-400 font-black uppercase text-[10px] tracking-widest transition-all">Cancelar</button>
                    <button type="submit" className="flex-[2] py-4 bg-slate-900 dark:bg-yellow-400 text-white dark:text-slate-900 rounded-[2rem] font-black uppercase text-xs shadow-xl active:scale-95 flex items-center justify-center gap-2 hover:bg-slate-800 transition-all transition-colors"><Save size={20}/> Salvar {activeTab === 'COMPANIES' ? 'Empresa' : 'Guichê'}</button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

const CompanyCard = ({ company, onDuplicate, onEdit, onDelete, isDeleting, setDeletingId }: any) => (
    <div className="bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm relative overflow-hidden flex flex-col h-full group hover:shadow-xl transition-all">
        <div className="flex items-center gap-4 mb-6">
            <div className="w-14 h-14 bg-indigo-50 dark:bg-indigo-900/10 rounded-2xl flex items-center justify-center text-indigo-600 transition-colors overflow-hidden border border-slate-200 dark:border-zinc-800 p-1">
                {company.logo_url ? (
                    <img
                        src={company.logo_url}
                        alt={company.nome_fantasia || company.name}
                        className="w-full h-full object-contain"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                          const parent = (e.target as HTMLElement).parentElement;
                          if (parent && !parent.querySelector('.company-fallback-icon')) {
                            const fb = document.createElement('div');
                            fb.className = 'company-fallback-icon text-indigo-600 flex items-center justify-center font-black text-sm uppercase';
                            fb.innerText = (company.nome_fantasia || company.name || 'E').slice(0, 2).toUpperCase();
                            parent.appendChild(fb);
                          }
                        }}
                    />
                ) : (
                    <Building2 size={28} />
                )}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-black text-slate-800 dark:text-zinc-100 uppercase text-xs truncate max-w-[150px] transition-colors">{company.nome_fantasia || company.name}</h3>
                  {!isCompanyActive(company) && (
                    <span className="px-2 py-0.5 rounded-full text-[8px] font-black uppercase bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">Inativa</span>
                  )}
                </div>
                <p className="text-[8px] font-mono text-slate-400 truncate max-w-[150px]">CNPJ: {company.cnpj}</p>
            </div>
        </div>
        <div className="space-y-1 text-[9px] text-slate-500 dark:text-zinc-400 font-bold uppercase flex-1 transition-colors">
            <p className="flex items-center gap-1">
              <MapPin size={12}/> {[company.address_city || company.city || company.cidade, company.address_state || company.state || company.uf].filter(Boolean).join(' - ') || 'Localização não informada'}
            </p>
            <p className="flex items-center gap-1">
              <Phone size={12}/> {company.contact_phone || company.telefone || company.phone || 'Sem telefone'}
            </p>
        </div>
        <div className="flex gap-2 pt-4 border-t border-slate-50 dark:border-zinc-800 justify-end mt-4 transition-colors">
            <button onClick={onDuplicate} title="Duplicar Empresa" className="p-3 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/10 rounded-xl transition-all"><Copy size={18} /></button>
            <button onClick={onEdit} title="Editar Empresa" className="p-3 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/10 rounded-xl transition-all"><Pencil size={18} /></button>
            {isDeleting ? (
                <button onClick={onDelete} className="px-4 py-2 bg-red-600 text-white text-[9px] font-black uppercase rounded-xl shadow-lg transition-all">SIm</button>
            ) : (
                <button onClick={() => setDeletingId(company.id)} title="Excluir Empresa" className="p-3 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/10 rounded-xl transition-all"><Trash2 size={18} /></button>
            )}
        </div>
    </div>
);

const BoothCard = ({ booth, onDuplicate, onEdit, onDelete, isDeleting, setDeletingId }: any) => (
    <div className="bg-white dark:bg-zinc-900 p-6 rounded-[2.5rem] border border-slate-100 dark:border-zinc-800 shadow-sm relative overflow-hidden flex flex-col h-full group hover:shadow-xl transition-all">
        <div className="flex items-center gap-4 mb-6">
            <div className="w-14 h-14 bg-yellow-50 dark:bg-yellow-900/10 rounded-2xl flex items-center justify-center text-yellow-600 transition-colors"><Ticket size={28} /></div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-black text-slate-800 dark:text-zinc-100 uppercase text-xs truncate max-w-[150px] transition-colors">{booth.name}</h3>
                  {!isBoothActive(booth) && (
                    <span className="px-2 py-0.5 rounded-full text-[8px] font-black uppercase bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">Inativo</span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-1">
                    <ShieldCheck size={10} className="text-emerald-500" />
                    <p className="text-[7px] font-black text-slate-400 uppercase ring-1 ring-slate-100 px-1 rounded-sm">Guichê Homologado</p>
                </div>
            </div>
        </div>
        <div className="space-y-1 text-[9px] text-slate-500 dark:text-zinc-400 font-bold uppercase flex-1 transition-colors">
            <p className="flex items-center gap-1"><UserCheck size={12}/> {booth.booth_manager || 'SEM GERENTE'}</p>
            <p className="flex items-center gap-1">
              <MapPin size={12}/> {[booth.address_city || booth.city, booth.address_state || booth.state].filter(Boolean).join(' - ') || 'Localização não informada'}
            </p>
            <p className="flex items-center gap-1"><Phone size={12}/> {booth.phone || booth.telefone || 'Sem telefone'}</p>
        </div>
        <div className="flex gap-2 pt-4 border-t border-slate-50 dark:border-zinc-800 justify-end mt-4 transition-colors">
            <button onClick={onDuplicate} title="Duplicar Guichê" className="p-3 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/10 rounded-xl transition-all"><Copy size={18} /></button>
            <button onClick={onEdit} title="Editar Guichê" className="p-3 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/10 rounded-xl transition-all"><Pencil size={18} /></button>
            {isDeleting ? (
                <button onClick={onDelete} className="px-4 py-2 bg-red-600 text-white text-[9px] font-black uppercase rounded-xl shadow-lg transition-all">Remover</button>
            ) : (
                <button onClick={() => setDeletingId(booth.id)} title="Excluir Guichê" className="p-3 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/10 rounded-xl transition-all"><Trash2 size={18} /></button>
            )}
        </div>
    </div>
);

export default CompanyManager;
