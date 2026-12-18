import React, { useState } from 'react';
import { DriverLog } from '../types';
import { CheckCircle2, AlertTriangle, Fuel, Disc, Lightbulb, FileText, Trash2 } from 'lucide-react';
import { collectMissingFields, RequiredFieldRule } from '../utils/validation';
import { SearchableSelect } from './SearchableSelect';

interface DailyLogTabProps {
  log?: DriverLog;
  onSave: (logData: Partial<DriverLog>) => void;
  addToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const DailyLogTab: React.FC<DailyLogTabProps> = ({ log, onSave, addToast }) => {
  const [formData, setFormData] = useState<Partial<DriverLog>>(log || {
    odometer_start: 0,
    odometer_end: 0,
    fuel_level_start: 'FULL',
    tire_condition_ok: true,
    lights_condition_ok: true,
    documents_ok: true,
    internal_cleaning_ok: true,
    damage_reported: false,
    notes: '',
    trip_occurrences: '',
    damage_details: ''
  });
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);

  const handleChange = (field: keyof DriverLog, value: any) => {
    setErrors(prev => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
    setFormError(null);
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSaveClick = () => {
    const rules: RequiredFieldRule[] = [
      {
        key: 'odometer_start',
        label: 'KM Inicial',
        value: formData.odometer_start,
        validator: (v: unknown) => v !== '' && v !== undefined && v !== null && Number.isFinite(Number(v)) && Number(v) >= 0
      },
      { key: 'fuel_level_start', label: 'Nível de Combustível', value: formData.fuel_level_start }
    ];

    if (formData.damage_reported) {
      rules.push({ key: 'damage_details', label: 'Detalhes da Avaria', value: formData.damage_details, validator: (v: unknown) => typeof v === 'string' && v.trim().length > 0 });
    }

    const { missingKeys, missingLabels } = collectMissingFields(rules);
    if (
      formData.odometer_end !== undefined &&
      formData.odometer_end !== null &&
      String(formData.odometer_end) !== '' &&
      Number(formData.odometer_end) > 0 &&
      Number(formData.odometer_end) < Number(formData.odometer_start || 0)
    ) {
      missingKeys.add('odometer_end');
      missingLabels.push('KM Final (não pode ser menor que KM Inicial)');
    }

    if (missingKeys.size > 0) {
      setErrors(missingKeys);
      const msg = `Preencha os campos obrigatórios: ${missingLabels.join(', ')}.`;
      setFormError(msg);
      addToast?.(msg, 'error');
      return;
    }

    setErrors(new Set());
    setFormError(null);
    onSave({
      ...formData,
      damage_details: (formData.damage_details || '').trim(),
      trip_occurrences: (formData.trip_occurrences || '').trim(),
      notes: (formData.notes || '').trim()
    });
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {formError && (
        <div className="bg-red-50 dark:bg-red-950/30 border-2 border-red-400 text-red-700 dark:text-red-300 text-xs font-bold rounded-2xl p-4 flex items-center gap-3">
          <AlertTriangle size={18} className="shrink-0" />
          <span>{formError}</span>
        </div>
      )}
      {/* Checklist Saída */}
      <div className="bg-slate-50 dark:bg-zinc-900 p-6 md:p-8 rounded-[2.5rem] border-2 border-slate-200 dark:border-zinc-800">
        <h3 className="text-sm font-black uppercase text-slate-500 mb-6 flex items-center gap-2 tracking-widest"><CheckCircle2 size={18} className="text-emerald-500"/> Checklist de Saída (Garagem)</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">KM Inicial *</label>
            <input type="number" className={`w-full px-5 py-4 bg-white dark:bg-zinc-800 border-2 rounded-2xl font-bold outline-none focus:border-yellow-400 transition-all dark:text-white ${errors.has('odometer_start') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-200 dark:border-zinc-700'}`} value={formData.odometer_start ?? ''} onChange={e => handleChange('odometer_start', e.target.value === '' ? '' : parseFloat(e.target.value))} placeholder="000000" />
          </div>
          <div>
            <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Nível de Combustível *</label>
            <SearchableSelect
              value={formData.fuel_level_start || 'FULL'}
              onChange={(val) => handleChange('fuel_level_start', val)}
              buttonClassName={`w-full px-5 py-4 bg-white dark:bg-zinc-800 border-2 rounded-2xl font-bold outline-none focus:border-yellow-400 transition-all dark:text-white ${errors.has('fuel_level_start') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-yellow-400/70 dark:border-zinc-700'}`}
              searchPlaceholder="Pesquisar nível..."
              options={[
                { value: 'FULL', label: 'Cheio' },
                { value: '3/4', label: '3/4' },
                { value: '1/2', label: '1/2' },
                { value: '1/4', label: '1/4' },
                { value: 'RESERVE', label: 'Reserva' }
              ]}
            />
          </div>
          <div className="flex items-center gap-4 p-4 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-slate-100 dark:border-zinc-700">
            <input type="checkbox" checked={formData.tire_condition_ok || false} onChange={e => handleChange('tire_condition_ok', e.target.checked)} className="w-6 h-6 accent-emerald-500 rounded-lg cursor-pointer" />
            <label className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 cursor-pointer select-none">Condição dos Pneus OK</label>
          </div>
          <div className="flex items-center gap-4 p-4 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-slate-100 dark:border-zinc-700">
            <input type="checkbox" checked={formData.lights_condition_ok || false} onChange={e => handleChange('lights_condition_ok', e.target.checked)} className="w-6 h-6 accent-emerald-500 rounded-lg cursor-pointer" />
            <label className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 cursor-pointer select-none">Funcionamento das Luzes OK</label>
          </div>
          <div className="flex items-center gap-4 p-4 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-slate-100 dark:border-zinc-700">
            <input type="checkbox" checked={formData.documents_ok || false} onChange={e => handleChange('documents_ok', e.target.checked)} className="w-6 h-6 accent-emerald-500 rounded-lg cursor-pointer" />
            <label className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 cursor-pointer select-none">Presença de Documentos OK</label>
          </div>
        </div>
      </div>

      {/* Checklist Chegada */}
      <div className="bg-slate-50 dark:bg-zinc-900 p-6 md:p-8 rounded-[2.5rem] border-2 border-slate-200 dark:border-zinc-800">
        <h3 className="text-sm font-black uppercase text-slate-500 mb-6 flex items-center gap-2 tracking-widest"><CheckCircle2 size={18} className="text-blue-500"/> Checklist de Chegada</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">KM Final</label>
            <input type="number" className={`w-full px-5 py-4 bg-white dark:bg-zinc-800 border-2 rounded-2xl font-bold outline-none focus:border-yellow-400 transition-all dark:text-white ${errors.has('odometer_end') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-slate-200 dark:border-zinc-700'}`} value={formData.odometer_end ?? ''} onChange={e => handleChange('odometer_end', e.target.value === '' ? '' : parseFloat(e.target.value))} placeholder="000000" />
          </div>
          <div className="flex items-center gap-4 p-4 bg-white dark:bg-zinc-800 rounded-2xl border-2 border-slate-100 dark:border-zinc-700 mt-6">
            <input type="checkbox" checked={formData.internal_cleaning_ok || false} onChange={e => handleChange('internal_cleaning_ok', e.target.checked)} className="w-6 h-6 accent-emerald-500 rounded-lg cursor-pointer" />
            <label className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300 cursor-pointer select-none">Limpeza Interna OK</label>
          </div>
          <div className="md:col-span-2">
            <label className="block text-[10px] font-black text-slate-400 uppercase mb-1 ml-2">Ocorrências no Trajeto</label>
            <textarea className="w-full px-5 py-4 bg-white dark:bg-zinc-800 border-2 border-slate-200 dark:border-zinc-700 rounded-2xl font-bold outline-none focus:border-yellow-400 transition-all dark:text-white h-32 resize-none" value={formData.trip_occurrences || ''} onChange={e => handleChange('trip_occurrences', e.target.value)} placeholder="Descreva ocorrências..." />
          </div>
          <div className="md:col-span-2">
            <div className="flex items-center gap-4 mb-4 p-4 bg-red-50 dark:bg-red-900/10 rounded-2xl border-2 border-red-100 dark:border-red-900/30">
               <input type="checkbox" checked={formData.damage_reported || false} onChange={e => handleChange('damage_reported', e.target.checked)} className="w-6 h-6 accent-red-500 rounded-lg cursor-pointer" />
               <label className="text-xs font-black uppercase text-red-500 cursor-pointer select-none flex items-center gap-2"><AlertTriangle size={16}/> Relatar Avarias</label>
            </div>
            {formData.damage_reported && (
              <div className="animate-in slide-in-from-top-2 duration-300">
                <label className="block text-[10px] font-black text-red-400 uppercase mb-1 ml-2">Detalhes da Avaria *</label>
                <textarea className={`w-full px-5 py-4 bg-red-50 dark:bg-red-900/20 border-2 rounded-2xl font-bold outline-none focus:border-red-400 transition-all text-red-700 dark:text-red-300 placeholder-red-300 h-32 resize-none ${errors.has('damage_details') ? 'border-red-500 ring-2 ring-red-500/20' : 'border-red-200 dark:border-red-800'}`} value={formData.damage_details || ''} onChange={e => handleChange('damage_details', e.target.value)} placeholder="Descreva as avarias encontradas..." />
              </div>
            )}
          </div>
        </div>
      </div>

      <button onClick={handleSaveClick} className="w-full py-5 bg-emerald-500 text-white rounded-3xl font-black uppercase text-xs shadow-xl hover:bg-emerald-600 active:scale-95 transition-all border-4 border-emerald-400/50 flex items-center justify-center gap-2">
        <CheckCircle2 size={20}/> Salvar Diário de Bordo
      </button>
    </div>
  );
};

export default DailyLogTab;
