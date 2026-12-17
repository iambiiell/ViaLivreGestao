import { db } from './database';
import { AppNotification } from '../types';
import { NotificationService } from './NotificationService';
import { MockNotificationService } from './MockNotificationService';
import { apiUrl } from '../utils/api';
import { safeLocalStorage } from '../utils/storage';

export interface EmailDispatchRecord {
  id: string;
  to: string;
  subject: string;
  body: string;
  type: 'VERIFICATION_CODE' | 'BACKUP_ATTACHMENT' | 'KEY_ACTIVATED' | 'KEY_EXPIRATION' | 'ALERT';
  code?: string;
  fileName?: string;
  attachmentDataUrl?: string;
  status: 'SENT' | 'SIMULATED' | 'FAILED';
  delivered?: boolean;
  provider?: string;
  errorMessage?: string;
  reason?: string;
  timestamp: string;
}

export interface VerificationCodeRecord {
  code: string;
  email: string;
  purpose: 'REGISTER' | 'PASSWORD_RESET' | 'PASSENGER_REGISTER';
  payload?: any;
  createdAt: number;
  expiresAt: number; // 15 minutes
}

const STORAGE_VERIFICATION_KEY = 'vialivre_pending_verification_codes';
const STORAGE_EMAIL_LOG_KEY = 'vialivre_email_dispatch_log';
const DISMISSED_ALERTS_KEY = 'vialivre_dismissed_alert_signatures';

function computeApproxSizeLabel(text: string): string {
  const bytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(text).length
    : text.length;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(0.01, bytes / 1024).toFixed(2)} KB`;
}

async function dispatchServerEmail(payload: Record<string, any>): Promise<{
  delivered: boolean;
  provider: string;
  errorMessage?: string;
  reason?: string;
}> {
  try {
    const res = await fetch(apiUrl('/api/email/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        delivered: false,
        provider: data?.provider || 'smtp-error',
        errorMessage: data?.error || `Falha HTTP ${res.status} ao enviar e-mail`
      };
    }
    return {
      delivered: Boolean(data?.delivered),
      provider: data?.provider || (data?.delivered ? 'nodemailer-smtp' : 'simulated'),
      errorMessage: data?.error,
      reason: data?.reason
    };
  } catch (err: any) {
    return {
      delivered: false,
      provider: 'network-error',
      errorMessage: err?.message || 'Erro de rede ao contactar servidor de e-mail'
    };
  }
}

export class EmailService {
  /**
   * Generates a 6-digit numeric verification code
   */
  static generate6DigitCode(): string {
    const codeNum = Math.floor(100000 + Math.random() * 900000);
    return codeNum.toString();
  }

  /**
   * Stores a verification code for an email with 15-minute validity
   */
  static storeVerificationCode(
    email: string,
    code: string,
    purpose: 'REGISTER' | 'PASSWORD_RESET' | 'PASSENGER_REGISTER',
    payload?: any
  ): VerificationCodeRecord {
    const now = Date.now();
    const record: VerificationCodeRecord = {
      code,
      email: email.trim().toLowerCase(),
      purpose,
      payload,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000 // 15 minutes
    };

    try {
      const existingStr = safeLocalStorage.getItem(STORAGE_VERIFICATION_KEY);
      const list: VerificationCodeRecord[] = existingStr ? JSON.parse(existingStr) : [];
      const filtered = list.filter(
        item => !(item.email === record.email && item.purpose === record.purpose)
      );
      filtered.push(record);
      safeLocalStorage.setItem(STORAGE_VERIFICATION_KEY, JSON.stringify(filtered));
    } catch (e) {
      console.warn('Erro ao salvar código de verificação:', e);
    }

    return record;
  }

  /**
   * Validates a 6-digit verification code
   */
  static verifyCode(
    email: string,
    inputCode: string,
    purpose: 'REGISTER' | 'PASSWORD_RESET' | 'PASSENGER_REGISTER'
  ): { valid: boolean; message: string; record?: VerificationCodeRecord } {
    const cleanCode = (inputCode || '').replace(/\D/g, '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();

    if (cleanCode.length !== 6) {
      return { valid: false, message: 'O código deve conter exatamente 6 dígitos numéricos.' };
    }

    try {
      const existingStr = safeLocalStorage.getItem(STORAGE_VERIFICATION_KEY);
      const list: VerificationCodeRecord[] = existingStr ? JSON.parse(existingStr) : [];

      const found = list.find(
        item => item.email === cleanEmail && item.purpose === purpose && item.code === cleanCode
      );

      if (!found) {
        return { valid: false, message: 'Código de 6 dígitos inválido ou não encontrado para este e-mail.' };
      }

      if (Date.now() > found.expiresAt) {
        return { valid: false, message: 'Este código expirou. Solicite um novo código de verificação.' };
      }

      const remaining = list.filter(item => item !== found);
      safeLocalStorage.setItem(STORAGE_VERIFICATION_KEY, JSON.stringify(remaining));

      return { valid: true, message: 'Código validado com sucesso!', record: found };
    } catch {
      return { valid: false, message: 'Erro ao validar o código.' };
    }
  }

  /**
   * Sends 6-digit verification code email
   */
  static async sendVerificationCodeEmail(
    email: string,
    userName: string,
    purpose: 'REGISTER' | 'PASSWORD_RESET' | 'PASSENGER_REGISTER',
    payload?: any
  ): Promise<{ code: string; record: EmailDispatchRecord }> {
    const code = this.generate6DigitCode();
    this.storeVerificationCode(email, code, purpose, payload);

    let subject = '';
    let actionDesc = '';

    if (purpose === 'REGISTER') {
      subject = `[ViaLivre] Código de Confirmação de Cadastro: ${code}`;
      actionDesc = 'utilizado para ativar sua conta de Administrador/Colaborador no sistema';
    } else if (purpose === 'PASSWORD_RESET') {
      subject = `[ViaLivre] Código para Redefinição de Senha: ${code}`;
      actionDesc = 'solicitado para redefinir sua senha de acesso';
    } else {
      subject = `[ViaLivre] Código de Verificação do Passageiro: ${code}`;
      actionDesc = 'para validar sua identificação no portal do passageiro';
    }

    const body = `Olá, ${userName || 'Usuário'}!\n\n` +
      `Seu código de verificação com 6 dígitos é:\n\n` +
      `👉  ${code}  👈\n\n` +
      `Este código é ${actionDesc} e tem validade de 15 minutos.\n\n` +
      `Se você não solicitou este código, por favor desconsidere este e-mail por motivos de segurança.\n\n` +
      `Atenciosamente,\nEquipe de Segurança & Suporte ViaLivre Gestão`;

    const serverRes = await dispatchServerEmail({
      to: email,
      subject,
      text: body,
      code,
      purpose
    });

    const dispatchRecord: EmailDispatchRecord = {
      id: `email-code-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      to: email,
      subject,
      body,
      type: 'VERIFICATION_CODE',
      code,
      status: serverRes.delivered ? 'SENT' : (serverRes.errorMessage ? 'FAILED' : 'SIMULATED'),
      delivered: serverRes.delivered,
      provider: serverRes.provider,
      errorMessage: serverRes.errorMessage,
      reason: serverRes.reason,
      timestamp: new Date().toISOString()
    };

    this.saveEmailLog(dispatchRecord);
    await MockNotificationService.sendEmail(email, subject, body);

    NotificationService.sendLocalNotification(subject, {
      body: `Seu código de verificação de 6 dígitos é: ${code}`,
      icon: '/Logo_ViaLivre.png'
    });

    return { code, record: dispatchRecord };
  }

  /**
   * Sends automated Root Administrator notification when a new key is activated
   */
  static async sendAdminKeyActivationAlert(
    adminEmail: string,
    keyDetails: {
      keyCode: string;
      planType: string;
      companyName?: string;
      activatedByName?: string;
      expiresAt: string;
      systemId?: string;
    }
  ): Promise<EmailDispatchRecord> {
    const subject = `[ViaLivre Gestão] 🔑 Chave de Ativação Ativada: ${keyDetails.keyCode}`;
    const body = `Prezado Administrador Raiz,\n\n` +
      `Informamos que uma nova chave de ativação foi vinculada com sucesso ao sistema ViaLivre Gestão:\n\n` +
      `• Chave / Código: ${keyDetails.keyCode}\n` +
      `• Plano: ${keyDetails.planType}\n` +
      `• Empresa / Unidade: ${keyDetails.companyName || 'Matriz'}\n` +
      `• Ativado por: ${keyDetails.activatedByName || 'Administrador'}\n` +
      `• Data de Expiração: ${new Date(keyDetails.expiresAt).toLocaleDateString('pt-BR')}\n` +
      `• Identificador do Sistema: ${keyDetails.systemId || 'Padrão'}\n\n` +
      `O sistema está ativo e operando com todos os privilégios liberados.\n\n` +
      `Atenciosamente,\nViaLivre Gestão - Central de Licenciamento`;

    const serverRes = await dispatchServerEmail({
      to: adminEmail,
      subject,
      text: body,
      purpose: 'KEY_ACTIVATED'
    });

    const dispatchRecord: EmailDispatchRecord = {
      id: `email-key-act-${Date.now()}`,
      to: adminEmail,
      subject,
      body,
      type: 'KEY_ACTIVATED',
      status: serverRes.delivered ? 'SENT' : (serverRes.errorMessage ? 'FAILED' : 'SIMULATED'),
      delivered: serverRes.delivered,
      provider: serverRes.provider,
      errorMessage: serverRes.errorMessage,
      reason: serverRes.reason,
      timestamp: new Date().toISOString()
    };

    this.saveEmailLog(dispatchRecord);
    await MockNotificationService.sendEmail(adminEmail, subject, body);

    try {
      await db.create<AppNotification>('notifications', {
        id: `notif-key-${Date.now()}`,
        system_id: keyDetails.systemId,
        title: `🔑 Nova Chave Ativada: ${keyDetails.keyCode}`,
        message: `A chave ${keyDetails.keyCode} (${keyDetails.planType}) foi ativada com sucesso para ${keyDetails.companyName || 'a organização'}. Validade até ${new Date(keyDetails.expiresAt).toLocaleDateString('pt-BR')}.`,
        type: 'SUCCESS',
        category: 'SYSTEM',
        target_role: 'ADMIN',
        is_read: false,
        created_at: new Date().toISOString()
      });
    } catch (e: any) {
      console.warn('[NOTIFICATION_SAVE_WARN] Falha não-bloqueante ao registrar notificação de chave:', e?.message || e);
    }

    return dispatchRecord;
  }

  /**
   * Sends automated Root Administrator notification when key/subscription is expiring
   */
  static async sendAdminKeyExpirationAlert(
    adminEmail: string,
    keyDetails: {
      keyCode?: string;
      planType: string;
      expiresAt: string;
      daysRemaining: number;
      systemId?: string;
    }
  ): Promise<EmailDispatchRecord> {
    const subject = `[ViaLivre Gestão] ⚠️ Aviso de Expiração: Plano ${keyDetails.planType} expira em ${keyDetails.daysRemaining} dia(s)`;
    const body = `Prezado Administrador Raiz,\n\n` +
      `Atenção: A licença do sistema ViaLivre Gestão está próxima do vencimento:\n\n` +
      `• Plano: ${keyDetails.planType}\n` +
      `• Chave Vinculada: ${keyDetails.keyCode || 'Licença Ativa'}\n` +
      `• Data de Expiração: ${new Date(keyDetails.expiresAt).toLocaleDateString('pt-BR')}\n` +
      `• Dias Restantes: ${keyDetails.daysRemaining} dia(s)\n\n` +
      `Para evitar a interrupção das operações de escala, venda de passagens e controle de ponto, renove sua chave de ativação na aba de Licenciamento.\n\n` +
      `Atenciosamente,\nViaLivre Gestão - Central de Licenciamento`;

    const serverRes = await dispatchServerEmail({
      to: adminEmail,
      subject,
      text: body,
      purpose: 'KEY_EXPIRATION'
    });

    const dispatchRecord: EmailDispatchRecord = {
      id: `email-key-exp-${Date.now()}`,
      to: adminEmail,
      subject,
      body,
      type: 'KEY_EXPIRATION',
      status: serverRes.delivered ? 'SENT' : (serverRes.errorMessage ? 'FAILED' : 'SIMULATED'),
      delivered: serverRes.delivered,
      provider: serverRes.provider,
      errorMessage: serverRes.errorMessage,
      reason: serverRes.reason,
      timestamp: new Date().toISOString()
    };

    this.saveEmailLog(dispatchRecord);
    await MockNotificationService.sendEmail(adminEmail, subject, body);

    try {
      await db.create<AppNotification>('notifications', {
        id: `notif-exp-${Date.now()}`,
        system_id: keyDetails.systemId,
        title: `⚠️ Licença Expira em ${keyDetails.daysRemaining} dia(s)`,
        message: `Sua assinatura do plano ${keyDetails.planType} expira no dia ${new Date(keyDetails.expiresAt).toLocaleDateString('pt-BR')}. Renove com uma nova chave para manter os serviços ativos.`,
        type: 'WARNING',
        category: 'SYSTEM',
        target_role: 'ADMIN',
        is_read: false,
        created_at: new Date().toISOString()
      });
    } catch (e: any) {
      console.warn('[NOTIFICATION_SAVE_WARN] Falha não-bloqueante ao registrar notificação de expiração:', e?.message || e);
    }

    return dispatchRecord;
  }

  /**
   * Sends backup email via backend SMTP API (/api/email/send) with JSON attachment and saves notification
   */
  static async sendAdminBackupFileEmail(
    adminEmail: string,
    fileName: string,
    backupJsonString: string,
    approxSizeOrUrl: string,
    systemId?: string,
    snapshotId?: string
  ): Promise<EmailDispatchRecord> {
    const cleanTargetEmail = (adminEmail || '').trim();
    const resolvedApproxSize =
      approxSizeOrUrl && !approxSizeOrUrl.startsWith('blob:') && !approxSizeOrUrl.startsWith('http')
        ? approxSizeOrUrl
        : computeApproxSizeLabel(backupJsonString || '{}');

    const subject = `[ViaLivre] 💾 Cópia de Segurança Completa em Anexo: ${fileName}`;
    const nowStr = new Date().toLocaleString('pt-BR');

    const body = `Olá, Administrador Raiz!\n\n` +
      `O arquivo completo de cópia de segurança (backup) do sistema ViaLivre Gestão foi gerado às ${nowStr}.\n\n` +
      `• Nome do Arquivo: ${fileName}\n` +
      `• Tamanho Aproximado: ${resolvedApproxSize}\n` +
      `• Destinatário: ${cleanTargetEmail}\n\n` +
      `O arquivo de backup em formato JSON segue anexo para seu resguardo e pode ser restaurado a qualquer momento na aba 'Restaurar' do painel administrativo.\n\n` +
      `Atenciosamente,\nViaLivre Gestão - Sistema Automatizado de Segurança de Dados`;

    const serverRes = cleanTargetEmail
      ? await dispatchServerEmail({
          to: cleanTargetEmail,
          subject,
          text: body,
          purpose: 'BACKUP_ATTACHMENT',
          fileName,
          attachmentText: backupJsonString
        })
      : {
          delivered: false,
          provider: 'missing-recipient',
          errorMessage: 'Nenhum e-mail de destino configurado para receber o backup.'
        };

    const dispatchRecord: EmailDispatchRecord = {
      id: `email-backup-${Date.now()}`,
      to: cleanTargetEmail,
      subject,
      body,
      type: 'BACKUP_ATTACHMENT',
      fileName,
      status: serverRes.delivered ? 'SENT' : (serverRes.errorMessage ? 'FAILED' : 'SIMULATED'),
      delivered: serverRes.delivered,
      provider: serverRes.provider,
      errorMessage: serverRes.errorMessage,
      reason: serverRes.reason,
      timestamp: new Date().toISOString()
    };

    this.saveEmailLog(dispatchRecord);
    if (cleanTargetEmail) {
      await MockNotificationService.sendEmail(cleanTargetEmail, subject, body);
    }

    try {
      await db.create<AppNotification>('notifications', {
        id: `notif-backup-${Date.now()}`,
        system_id: systemId,
        title: serverRes.delivered
          ? `💾 Backup Enviado por E-mail: ${fileName}`
          : `💾 Backup Gerado: ${fileName}`,
        message: serverRes.delivered
          ? `Uma cópia do backup (${resolvedApproxSize}) foi enviada com sucesso via SMTP para ${cleanTargetEmail}.`
          : `Backup (${resolvedApproxSize}) gerado. E-mail para ${cleanTargetEmail || 'administrador'} não pôde ser entregue automaticamente (${serverRes.reason || serverRes.errorMessage || 'SMTP não configurado'}). Use o botão abaixo para baixar o JSON.`,
        type: serverRes.delivered ? 'SUCCESS' : 'INFO',
        category: 'SYSTEM',
        target_role: 'ADMIN',
        is_read: false,
        created_at: new Date().toISOString(),
        metadata: {
          ...(snapshotId ? { snapshot_id: snapshotId } : {}),
          file_name: fileName,
          backup_size: resolvedApproxSize,
          sent_to_email: cleanTargetEmail,
          email_delivered: serverRes.delivered,
          email_provider: serverRes.provider,
          ...(serverRes.reason ? { email_reason: serverRes.reason } : {}),
          ...(serverRes.errorMessage ? { email_error: serverRes.errorMessage } : {})
        }
      });
    } catch (e: any) {
      console.warn('[NOTIFICATION_SAVE_WARN] Falha não-bloqueante ao registrar notificação de backup:', e?.message || e);
    }

    return dispatchRecord;
  }

  /**
   * Save email record to history with strict quota protection and FIFO management
   */
  private static saveEmailLog(record: EmailDispatchRecord) {
    try {
      const sanitizedRecord: EmailDispatchRecord = {
        ...record,
        attachmentDataUrl: undefined,
        body: record.body && record.body.length > 2000
          ? record.body.substring(0, 2000) + '... [Conteúdo truncado]'
          : record.body
      };

      const existingStr = safeLocalStorage.getItem(STORAGE_EMAIL_LOG_KEY);
      let list: EmailDispatchRecord[] = [];
      try {
        list = existingStr ? JSON.parse(existingStr) : [];
        if (!Array.isArray(list)) list = [];
      } catch {
        list = [];
      }

      list.unshift(sanitizedRecord);
      const trimmed = list.slice(0, 40);
      safeLocalStorage.setItem(STORAGE_EMAIL_LOG_KEY, JSON.stringify(trimmed));

      window.dispatchEvent(new CustomEvent('vialivre-email-dispatched', { detail: sanitizedRecord }));
    } catch (e) {
      console.warn('Erro ao salvar log de e-mail:', e);
    }
  }

  /**
   * Get email history log
   */
  static getEmailLog(): EmailDispatchRecord[] {
    try {
      const str = safeLocalStorage.getItem(STORAGE_EMAIL_LOG_KEY);
      const parsed = str ? JSON.parse(str) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Dismissed alert signatures store to prevent deleted alerts from resurrecting
   */
  static getDismissedAlertSignatures(): Set<string> {
    try {
      const raw = safeLocalStorage.getItem(DISMISSED_ALERTS_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  }

  static dismissAlertSignature(signature: string) {
    if (!signature) return;
    try {
      const set = this.getDismissedAlertSignatures();
      set.add(signature);
      safeLocalStorage.setItem(DISMISSED_ALERTS_KEY, JSON.stringify(Array.from(set)));
    } catch {}
  }

  static dismissNotificationAlert(notif: any) {
    if (!notif) return;
    if (notif.id) this.dismissAlertSignature(notif.id);
    if (notif.category && notif.title) this.dismissAlertSignature(`${notif.category}::${notif.title}`);
    const meta = typeof notif.metadata === 'string'
      ? (() => { try { return JSON.parse(notif.metadata); } catch { return {}; } })()
      : (notif.metadata || {});
    if (meta.signature) this.dismissAlertSignature(meta.signature);
    if (meta.trip_id) {
      this.dismissAlertSignature(`trip_${meta.trip_id}`);
      this.dismissAlertSignature(`trip_delay_${meta.trip_id}`);
    }
    if (meta.vehicle_id) {
      this.dismissAlertSignature(`vehicle_${meta.vehicle_id}`);
      this.dismissAlertSignature(`maint_${meta.vehicle_id}`);
      this.dismissAlertSignature(String(meta.vehicle_id));
    }
    if (meta.occurrence_id) {
      this.dismissAlertSignature(`occ_${meta.occurrence_id}`);
      this.dismissAlertSignature(String(meta.occurrence_id));
    }
    if (meta.time_entry_id) {
      this.dismissAlertSignature(`time_${meta.time_entry_id}`);
      this.dismissAlertSignature(String(meta.time_entry_id));
    }
  }

  static clearDismissedAlertSignatures() {
    try {
      safeLocalStorage.removeItem(DISMISSED_ALERTS_KEY);
    } catch {}
  }
}
