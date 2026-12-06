import crypto from 'crypto';
import nodemailer from 'nodemailer';

export type EmailTransportName = 'resend' | 'brevo' | 'webhook' | 'smtp';

export interface EmailSendResult {
  success: boolean;
  error?: string;
  transport?: EmailTransportName;
  sender?: string;
  attempts?: number;
}

export interface EmailSendOptions {
  fetchImpl?: typeof fetch;
  smtpTransporterOverride?: {
    sendMail: (mailOptions: any) => Promise<any>;
  };
  retryDelayMs?: number;
}

const EMAIL_FORMAT_REGEX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const CRLF_OR_NULL_REGEX = /[\r\n\0]/;

export function escapeEmailHtml(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function hasCrlfHeaderInjection(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return CRLF_OR_NULL_REGEX.test(value);
}

export function isValidEmailAddress(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  if (hasCrlfHeaderInjection(trimmed)) return false;
  return EMAIL_FORMAT_REGEX.test(trimmed);
}

export function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0) return clean;
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex);
  if (local.length <= 2) return `${local[0] || '*'}***${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, Math.max(2, local.length - 2)))}${domain}`;
}

export function hashOtpCode(
  secretKey: Buffer | string,
  scope: string,
  identifier: string,
  code: string
): string {
  return crypto
    .createHmac('sha256', secretKey)
    .update(`${scope}:${identifier.trim().toLowerCase()}:${code.trim()}`)
    .digest('hex');
}

export function verifyHashedOtpCode(
  secretKey: Buffer | string,
  scope: string,
  identifier: string,
  candidateCode: string,
  expectedHash: string
): boolean {
  if (!expectedHash || typeof candidateCode !== 'string') return false;
  const candidateHash = hashOtpCode(secretKey, scope, identifier, candidateCode);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Pooled SMTP transporter cache keyed by connection parameters to reuse TLS connections under burst traffic
const smtpTransporterPoolCache = new Map<string, nodemailer.Transporter>();

function getOrCreatePooledSmtpTransporter(cfg: {
  isGmail: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
}): nodemailer.Transporter {
  const cacheKey = `${cfg.isGmail ? 'gmail' : `${cfg.smtpHost}:${cfg.smtpPort}`}|${cfg.smtpUser}|${crypto.createHash('sha256').update(cfg.smtpPass).digest('hex').slice(0, 12)}`;
  const existing = smtpTransporterPoolCache.get(cacheKey);
  if (existing) return existing;

  const transporter = cfg.isGmail
    ? nodemailer.createTransport({
        service: 'gmail',
        auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        connectionTimeout: 7000,
        greetingTimeout: 7000,
        socketTimeout: 7000
      })
    : nodemailer.createTransport({
        host: cfg.smtpHost,
        port: cfg.smtpPort,
        secure: cfg.smtpPort === 465,
        auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        connectionTimeout: 7000,
        greetingTimeout: 7000,
        socketTimeout: 7000
      });

  smtpTransporterPoolCache.set(cacheKey, transporter);
  return transporter;
}

export function clearSmtpTransportPoolForTests(): void {
  for (const transporter of smtpTransporterPoolCache.values()) {
    try {
      if (typeof transporter.close === 'function') {
        transporter.close();
      }
    } catch {}
  }
  smtpTransporterPoolCache.clear();
}

export function buildEmailTemplate({
  title,
  preheader,
  accentColor = '#2563eb',
  badgeText,
  heroTitle,
  mainContentHtml,
  footerNote
}: {
  title: string;
  preheader?: string;
  accentColor?: string;
  badgeText: string;
  heroTitle: string;
  mainContentHtml: string;
  footerNote?: string;
}): string {
  const safeTitle = escapeEmailHtml(title);
  const safePreheader = escapeEmailHtml(preheader || '');
  const safeBadge = escapeEmailHtml(badgeText);
  const safeHeroTitle = escapeEmailHtml(heroTitle);
  const safeFooter = footerNote
    ? escapeEmailHtml(footerNote)
    : 'This is an official system notice. If you did not request this email, you may safely ignore it.';
  const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(accentColor) ? accentColor : '#2563eb';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
    .email-container { max-width: 580px; margin: 32px auto; background: #ffffff; border-radius: 24px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.08), 0 8px 10px -6px rgba(15, 23, 42, 0.04); border: 1px solid #e2e8f0; }
    .email-header { background: linear-gradient(135deg, #0b132b 0%, #172554 55%, #1e1b4b 100%); padding: 36px 32px 30px; text-align: center; border-bottom: 3px solid ${safeAccent}; }
    .email-body { padding: 36px 32px 28px; color: #334155; line-height: 1.6; }
    .email-footer { background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 24px 32px; text-align: center; font-size: 12px; color: #64748b; }
    @media only screen and (max-width: 600px) {
      .email-container { margin: 0; border-radius: 0; }
      .email-header { padding: 28px 20px 22px; }
      .email-body { padding: 28px 20px 20px; }
    }
  </style>
</head>
<body>
  ${safePreheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreheader}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <div class="email-container" style="text-align: left;">
          <div class="email-header" style="text-align: center;">
            <div style="margin-bottom: 20px;">
              <div style="display: inline-block; padding: 10px 28px; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 100px; box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25);">
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
                  <tr>
                    <td valign="middle" style="padding-right: 12px;">
                      <div style="width: 34px; height: 34px; line-height: 34px; background: linear-gradient(135deg, #3b82f6 0%, #4f46e5 100%); border-radius: 10px; text-align: center; color: #ffffff; font-weight: 900; font-size: 19px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.5);">
                        P
                      </div>
                    </td>
                    <td valign="middle">
                      <span style="color: #ffffff; font-size: 26px; font-weight: 900; letter-spacing: 4px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; text-transform: uppercase;">
                        PENTRIC
                      </span>
                    </td>
                  </tr>
                </table>
              </div>
            </div>

            <div style="margin-bottom: 12px;">
              <span style="display:inline-block; padding: 5px 14px; background: rgba(255,255,255,0.12); color: #93c5fd; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; border-radius: 20px; border: 1px solid rgba(255,255,255,0.18);">
                ${safeBadge}
              </span>
            </div>

            <h1 style="color: #ffffff; font-size: 24px; font-weight: 800; margin: 0 0 6px 0; letter-spacing: -0.5px;">${safeHeroTitle}</h1>
            <p style="color: #94a3b8; font-size: 13px; margin: 0; font-weight: 500;">Pentric Intelligent Academic Scheduling</p>
          </div>

          <div class="email-body" style="text-align: left; padding: 32px 28px 26px; color: #334155; line-height: 1.6;">
            ${mainContentHtml}
          </div>

          <div class="email-footer">
            <div style="margin-bottom: 8px;">
              <span style="font-weight: 900; color: #0f172a; letter-spacing: 1.5px; font-size: 13px;">PENTRIC</span>
              <span style="color: #cbd5e1; margin: 0 6px;">•</span>
              <span>Intelligent Academic Scheduling</span>
            </div>
            <p style="margin: 0 0 6px 0; color: #94a3b8; font-size: 11px;">
              ${safeFooter}
            </p>
          </div>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

const waitMs = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function sendEmailMessage(
  {
    to,
    subject,
    html,
    text,
    fromName = 'Pentric Timetable'
  }: {
    to: string;
    subject: string;
    html: string;
    text: string;
    fromName?: string;
  },
  options: EmailSendOptions = {}
): Promise<EmailSendResult> {
  const cleanTo = typeof to === 'string' ? to.trim().toLowerCase() : '';
  const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
  const cleanFromName = typeof fromName === 'string' ? fromName.trim() : 'Pentric Timetable';

  if (!isValidEmailAddress(cleanTo)) {
    return { success: false, error: 'Invalid recipient email address.' };
  }
  if (!cleanSubject || hasCrlfHeaderInjection(cleanSubject) || hasCrlfHeaderInjection(cleanFromName)) {
    return { success: false, error: 'Invalid email header characters detected.' };
  }

  const fetchFn = options.fetchImpl || fetch;
  const retryDelayBase = typeof options.retryDelayMs === 'number' ? options.retryDelayMs : 80;

  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  const rawFrom = (process.env.RESEND_FROM || process.env.EMAIL_FROM || '').trim().replace(/^["']|["']$/g, '');
  const angleMatch = rawFrom.match(/<([^>\s]+@[^>\s]+)>/);
  const plainEmail = rawFrom.match(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/);
  const candidateEmail = angleMatch ? angleMatch[1] : (plainEmail ? rawFrom : '');
  const isPublicFreeMail = /@(gmail|yahoo|outlook|hotmail|live|aol|icloud)\.com$/i.test(candidateEmail);
  const hasVerifiedResendDomain = Boolean(resendApiKey && candidateEmail && !isPublicFreeMail);
  const resolvedResendEmail = hasVerifiedResendDomain ? candidateEmail : 'onboarding@resend.dev';

  const brevoApiKey = (process.env.BREVO_API_KEY || '').trim();
  const rawBrevoFrom = (process.env.BREVO_FROM || process.env.EMAIL_FROM || process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  const brevoAngle = rawBrevoFrom.match(/<([^>\s]+@[^>\s]+)>/);
  const brevoPlain = rawBrevoFrom.match(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/);
  const brevoSenderEmail = brevoAngle ? brevoAngle[1] : (brevoPlain ? rawBrevoFrom : '');

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  const webhookSecret = (process.env.EMAIL_WEBHOOK_SECRET || '').trim();

  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const hasSmtp = Boolean(options.smtpTransporterOverride || (smtpUser && smtpPass));
  const isGmail = smtpHost.toLowerCase().includes('gmail');
  const rawSmtpFrom = (process.env.SMTP_FROM || '').trim();
  const smtpFrom = (isGmail || !rawSmtpFrom)
    ? `"${cleanFromName}" <${smtpUser || 'noreply@pentric.edu'}>`
    : rawSmtpFrom;

  let totalAttempts = 0;

  const waitWithJitter = (attemptIdx: number) => {
    const jitter = Math.floor(Math.random() * Math.max(1, retryDelayBase));
    return waitMs(retryDelayBase * (attemptIdx + 1) + jitter);
  };

  const tryResend = async (): Promise<EmailSendResult> => {
    if (!resendApiKey) return { success: false, error: 'RESEND_API_KEY not set' };
    for (let attempt = 0; attempt < 3; attempt++) {
      totalAttempts++;
      try {
        const res = await fetchFn('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: `${cleanFromName} <${resolvedResendEmail}>`,
            to: [cleanTo],
            subject: cleanSubject,
            html,
            text
          }),
          signal: AbortSignal.timeout(8000)
        });
        const data: any = await res.json().catch(() => ({}));
        if (res.ok) {
          console.log(`[Email Dispatcher] Email accepted by Resend for ${cleanTo} (from: ${resolvedResendEmail})`);
          return { success: true, transport: 'resend', sender: resolvedResendEmail, attempts: totalAttempts };
        }
        if (attempt < 2 && isTransientHttpStatus(res.status)) {
          await waitWithJitter(attempt);
          continue;
        }
        const errorMsg = data?.message || `Resend API returned status ${res.status}`;
        console.warn(`[Email Dispatcher] Resend API declined ${cleanTo}: ${errorMsg}`);
        return { success: false, error: `Email delivery rejected by Resend: ${errorMsg}`, attempts: totalAttempts };
      } catch (e: any) {
        if (attempt < 2) {
          await waitWithJitter(attempt);
          continue;
        }
        console.warn(`[Email Dispatcher] Resend dispatch notice for ${cleanTo}: ${e?.message}`);
        return { success: false, error: e?.message || 'Resend email dispatch failed', attempts: totalAttempts };
      }
    }
    return { success: false, error: 'Resend email dispatch failed', attempts: totalAttempts };
  };

  const tryBrevo = async (): Promise<EmailSendResult> => {
    if (!brevoApiKey) return { success: false, error: 'BREVO_API_KEY not set' };
    if (!brevoSenderEmail) {
      return { success: false, error: 'BREVO_FROM (verified sender email) is required when using BREVO_API_KEY.' };
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      totalAttempts++;
      try {
        const res = await fetchFn('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': brevoApiKey,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({
            sender: { name: cleanFromName, email: brevoSenderEmail },
            to: [{ email: cleanTo }],
            subject: cleanSubject,
            htmlContent: html,
            textContent: text
          }),
          signal: AbortSignal.timeout(8000)
        });
        const data: any = await res.json().catch(() => ({}));
        if (res.ok) {
          console.log(`[Email Dispatcher] Email accepted by Brevo for ${cleanTo} (from: ${brevoSenderEmail})`);
          return { success: true, transport: 'brevo', sender: brevoSenderEmail, attempts: totalAttempts };
        }
        if (attempt < 2 && isTransientHttpStatus(res.status)) {
          await waitWithJitter(attempt);
          continue;
        }
        const errorMsg = data?.message || data?.code || `Brevo API returned status ${res.status}`;
        console.warn(`[Email Dispatcher] Brevo API declined ${cleanTo}: ${errorMsg}`);
        return { success: false, error: `Email delivery rejected by Brevo: ${errorMsg}`, attempts: totalAttempts };
      } catch (e: any) {
        if (attempt < 2) {
          await waitWithJitter(attempt);
          continue;
        }
        console.warn(`[Email Dispatcher] Brevo dispatch notice for ${cleanTo}: ${e?.message}`);
        return { success: false, error: e?.message || 'Brevo email dispatch failed', attempts: totalAttempts };
      }
    }
    return { success: false, error: 'Brevo email dispatch failed', attempts: totalAttempts };
  };

  const tryWebhook = async (): Promise<EmailSendResult> => {
    if (!webhookUrl) return { success: false, error: 'EMAIL_WEBHOOK_URL not set' };
    for (let attempt = 0; attempt < 3; attempt++) {
      totalAttempts++;
      try {
        const res = await fetchFn(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: cleanTo,
            subject: cleanSubject,
            html,
            text,
            fromName: cleanFromName,
            ...(webhookSecret ? { secret: webhookSecret } : {})
          }),
          signal: AbortSignal.timeout(10000)
        });
        const rawText = await res.text();
        let data: any = {};
        try { data = JSON.parse(rawText); } catch {}
        if (res.ok && data?.success !== false) {
          const sender = typeof data?.sender === 'string' ? data.sender : 'Gmail Relay';
          console.log(`[Email Dispatcher] Email dispatched via HTTPS Webhook to ${cleanTo}`);
          return { success: true, transport: 'webhook', sender, attempts: totalAttempts };
        }
        if (attempt < 2 && isTransientHttpStatus(res.status)) {
          await waitWithJitter(attempt);
          continue;
        }
        const errorMsg = data?.error || `Webhook relay returned status ${res.status}`;
        console.warn(`[Email Dispatcher] Webhook relay declined ${cleanTo}: ${errorMsg}`);
        return { success: false, error: errorMsg, attempts: totalAttempts };
      } catch (e: any) {
        if (attempt < 2) {
          await waitWithJitter(attempt);
          continue;
        }
        console.warn(`[Email Dispatcher] Webhook relay notice for ${cleanTo}: ${e?.message}`);
        return { success: false, error: e?.message || 'Email webhook relay failed', attempts: totalAttempts };
      }
    }
    return { success: false, error: 'Email webhook relay failed', attempts: totalAttempts };
  };

  const trySmtp = async (): Promise<EmailSendResult> => {
    if (!hasSmtp) return { success: false, error: 'SMTP credentials not set' };
    totalAttempts++;
    try {
      const transporter = options.smtpTransporterOverride || getOrCreatePooledSmtpTransporter({
        isGmail,
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPass
      });

      const info = await transporter.sendMail({
        from: smtpFrom,
        replyTo: smtpUser || undefined,
        to: cleanTo,
        subject: cleanSubject,
        text,
        html
      });

      const rejected = Array.isArray(info?.rejected) ? info.rejected : [];
      const accepted = Array.isArray(info?.accepted) ? info.accepted : [];
      if (rejected.length > 0 || accepted.length === 0) {
        const rejectReason = `SMTP server did not accept recipient ${cleanTo} (response: ${info?.response || 'none'})`;
        console.warn(`[Email Dispatcher] ${rejectReason}`);
        return { success: false, error: rejectReason, attempts: totalAttempts };
      }

      console.log(`[Email Dispatcher] Email dispatched via SMTP (${smtpUser || 'override'}) to ${cleanTo} [msgId=${info.messageId}, resp=${info.response}]`);
      return { success: true, transport: 'smtp', sender: smtpUser || 'smtp-relay', attempts: totalAttempts };
    } catch (err: any) {
      console.warn(`[Email Dispatcher] Outbound SMTP notice for ${cleanTo}: ${err?.message}`);
      return { success: false, error: err?.message || 'Outbound email delivery failed', attempts: totalAttempts };
    }
  };

  if (!resendApiKey && !brevoApiKey && !webhookUrl && !hasSmtp) {
    console.warn(`[Email Dispatcher] Outbound email credentials unconfigured for: ${cleanTo}`);
    return {
      success: false,
      error: 'Email delivery service is not configured on this server. Set BREVO_API_KEY + BREVO_FROM, EMAIL_WEBHOOK_URL, RESEND_API_KEY (verified domain), or SMTP_USER + SMTP_PASS.'
    };
  }

  const attemptErrors: string[] = [];

  if (hasVerifiedResendDomain) {
    const resResult = await tryResend();
    if (resResult.success) return resResult;
    if (resResult.error) attemptErrors.push(resResult.error);
  }

  if (brevoApiKey) {
    const brevoResult = await tryBrevo();
    if (brevoResult.success) return brevoResult;
    if (brevoResult.error) attemptErrors.push(brevoResult.error);
  }

  if (webhookUrl) {
    const hookResult = await tryWebhook();
    if (hookResult.success) return hookResult;
    if (hookResult.error) attemptErrors.push(hookResult.error);
  }

  if (hasSmtp) {
    const smtpResult = await trySmtp();
    if (smtpResult.success) return smtpResult;
    if (smtpResult.error) attemptErrors.push(smtpResult.error);
  }

  if (resendApiKey && !hasVerifiedResendDomain) {
    const resendResult = await tryResend();
    if (resendResult.success) return resendResult;
    const isSandboxRestriction = /only send testing emails to your own email|verify a domain/i.test(resendResult.error || '');
    if (isSandboxRestriction) {
      const priorSummary = attemptErrors.length > 0
        ? `Prior configured transport(s) failed: ${attemptErrors.join(' | ')}. `
        : '';
      return {
        success: false,
        attempts: totalAttempts,
        error: `${priorSummary}${resendResult.error} Alternatively (without buying a domain), verify a sender in BREVO_API_KEY + BREVO_FROM, EMAIL_WEBHOOK_URL, or SMTP_USER + SMTP_PASS.`
      };
    }
    if (resendResult.error) attemptErrors.push(resendResult.error);
  }

  return {
    success: false,
    attempts: totalAttempts,
    error: attemptErrors.length > 0 ? attemptErrors.join(' | ') : 'Outbound email delivery failed.'
  };
}

export async function sendVerificationEmail(
  recipientEmail: string,
  code: string,
  recipientName?: string,
  options?: EmailSendOptions
): Promise<EmailSendResult> {
  const digits = String(code).split('');
  const safeName = escapeEmailHtml(recipientName || 'Faculty Member');
  const digitsHtml = digits.map(d => `
    <td align="center" style="padding: 0 4px;">
      <div style="width: 44px; height: 56px; line-height: 56px; background: #ffffff; border: 2px solid #3b82f6; border-radius: 12px; font-size: 28px; font-weight: 900; color: #1e3a8a; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
        ${escapeEmailHtml(d)}
      </div>
    </td>
  `).join('');

  const subject = `Pentric Verification Code: ${code}`;
  const textContent = `Hello ${recipientName || 'Faculty Member'},\n\n` +
    `Your 6-digit verification code for Pentric Academic Timetable is:\n\n` +
    `  ${code}\n\n` +
    `This verification code will expire in 15 minutes. Enter this code to verify your email and complete registration.\n\n` +
    `If you did not request this verification code, please ignore this email.\n\n` +
    `Best regards,\nPentric Academic Administration`;

  const mainContentHtml = `
    <p style="font-size: 15px; color: #1e293b; margin: 0 0 16px 0;">
      Hello <strong>${safeName}</strong>,
    </p>
    <p style="font-size: 14px; color: #475569; margin: 0 0 24px 0; line-height: 1.6;">
      Thank you for registering on Pentric Academic Timetable. To protect our academic portal against automated bots and verify that you are a genuine faculty member, please use the 6-digit verification code below:
    </p>

    <div style="background: linear-gradient(180deg, #eff6ff 0%, #dbeafe 100%); border: 1px solid #bfdbfe; border-radius: 18px; padding: 26px 16px; margin: 24px 0; text-align: center;">
      <div style="font-size: 12px; font-weight: 800; color: #1e40af; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 14px;">
        One-Time Verification Code
      </div>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
        <tr>
          ${digitsHtml}
        </tr>
      </table>
      <div style="margin-top: 16px; font-size: 12px; font-weight: 600; color: #3b82f6;">
        Valid for 15 minutes • Single use only
      </div>
    </div>

    <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 14px 16px; border-radius: 8px; margin: 24px 0 20px 0;">
      <p style="font-size: 13px; color: #334155; margin: 0; font-weight: 500;">
        <strong>Anti-Imposter Notice:</strong> Once your email is verified, your registration will be reviewed by your school administrator to verify faculty authenticity before granting access to institutional schedules.
      </p>
    </div>

    <p style="font-size: 12px; color: #94a3b8; margin: 0; line-height: 1.5;">
      Never share this code with anyone. Our administrators will never ask for your verification code.
    </p>
  `;

  const htmlContent = buildEmailTemplate({
    title: `Pentric Verification Code: ${code}`,
    preheader: `Your verification code is ${code}. Valid for 15 minutes.`,
    accentColor: '#2563eb',
    badgeText: 'SECURITY VERIFICATION',
    heroTitle: 'Anti-Bot Email Verification',
    mainContentHtml,
    footerNote: 'This email was generated in response to an account registration attempt at your institution.'
  });

  return sendEmailMessage(
    {
      to: recipientEmail,
      subject,
      html: htmlContent,
      text: textContent,
      fromName: 'Pentric Verification'
    },
    options
  );
}

export async function sendPasswordResetEmail(
  recipientEmail: string,
  code: string,
  recipientName?: string,
  accountRole: 'TEACHER' | 'ADMIN' = 'TEACHER',
  options?: EmailSendOptions
): Promise<EmailSendResult> {
  const digits = String(code).split('');
  const safeName = escapeEmailHtml(recipientName || (accountRole === 'ADMIN' ? 'Administrator' : 'Faculty Member'));
  const digitsHtml = digits.map(d => `
    <td align="center" style="padding: 0 4px;">
      <div style="width: 44px; height: 56px; line-height: 56px; background: #ffffff; border: 2px solid #4f46e5; border-radius: 12px; font-size: 28px; font-weight: 900; color: #312e81; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
        ${escapeEmailHtml(d)}
      </div>
    </td>
  `).join('');

  const subject = `Pentric Password Reset Code: ${code}`;
  const textContent = `Hello ${recipientName || 'Account Holder'},\n\n` +
    `We received a request to reset the password for your Pentric Academic Timetable (${accountRole === 'ADMIN' ? 'Administrator' : 'Faculty'}) account.\n\n` +
    `Your 6-digit password reset code is:\n\n` +
    `  ${code}\n\n` +
    `This code expires in 15 minutes and can only be used once.\n` +
    `If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.\n\n` +
    `Best regards,\nPentric Account Security`;

  const mainContentHtml = `
    <p style="font-size: 15px; color: #1e293b; margin: 0 0 16px 0;">
      Hello <strong>${safeName}</strong>,
    </p>
    <p style="font-size: 14px; color: #475569; margin: 0 0 24px 0; line-height: 1.6;">
      We received a request to reset the password for your Pentric ${accountRole === 'ADMIN' ? 'Administrator' : 'Faculty'} account. Enter the 6-digit reset code below on the Forgot Password screen to set a new password:
    </p>

    <div style="background: linear-gradient(180deg, #eef2ff 0%, #e0e7ff 100%); border: 1px solid #c7d2fe; border-radius: 18px; padding: 26px 16px; margin: 24px 0; text-align: center;">
      <div style="font-size: 12px; font-weight: 800; color: #3730a3; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 14px;">
        Password Reset Code
      </div>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin: 0 auto;">
        <tr>
          ${digitsHtml}
        </tr>
      </table>
      <div style="margin-top: 16px; font-size: 12px; font-weight: 600; color: #4f46e5;">
        Valid for 15 minutes • Single use only
      </div>
    </div>

    <div style="background: #f8fafc; border-left: 4px solid #4f46e5; padding: 14px 16px; border-radius: 8px; margin: 24px 0 20px 0;">
      <p style="font-size: 13px; color: #334155; margin: 0; font-weight: 500;">
        <strong>Didn't request this?</strong> Your password has not been changed yet. If you did not initiate this request, simply ignore this message.
      </p>
    </div>

    <p style="font-size: 12px; color: #94a3b8; margin: 0; line-height: 1.5;">
      Never share your reset code with anyone. Pentric staff will never ask for this code.
    </p>
  `;

  const htmlContent = buildEmailTemplate({
    title: `Pentric Password Reset Code: ${code}`,
    preheader: `Your password reset code is ${code}. Valid for 15 minutes.`,
    accentColor: '#4f46e5',
    badgeText: 'PASSWORD RECOVERY',
    heroTitle: 'Reset Your Password',
    mainContentHtml,
    footerNote: 'This email was sent in response to a Forgot Password request on Pentric.'
  });

  return sendEmailMessage(
    {
      to: recipientEmail,
      subject,
      html: htmlContent,
      text: textContent,
      fromName: 'Pentric Account Security'
    },
    options
  );
}

export interface DeveloperReportRow {
  label: string;
  value: string;
  status?: 'PASS' | 'FAIL' | 'INFO';
}

export interface DeveloperReportSection {
  heading: string;
  rows: DeveloperReportRow[];
}

export async function sendDeveloperReportEmail(
  params: {
    toEmail: string;
    title: string;
    subtitle?: string;
    summaryBadge?: string;
    kpis?: Array<{ label: string; value: string }>;
    sections: DeveloperReportSection[];
    notes?: string[];
    portalUrl?: string;
  },
  options?: EmailSendOptions
): Promise<EmailSendResult> {
  const safeTitle = escapeEmailHtml(params.title);
  const safeSubtitle = params.subtitle ? escapeEmailHtml(params.subtitle) : '';
  const safePortalUrl =
    params.portalUrl && /^https?:\/\/[^\s"'<>]+$/i.test(params.portalUrl.trim())
      ? params.portalUrl.trim()
      : '';

  const kpiHtml =
    Array.isArray(params.kpis) && params.kpis.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin: 0 0 22px 0; border-collapse: separate; border-spacing: 8px 0;">
          <tr>
            ${params.kpis
              .map(
                k => `<td width="${Math.floor(100 / params.kpis!.length)}%" style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 10px; text-align: center; vertical-align: top;">
                  <div style="font-size: 18px; font-weight: 800; color: #0f172a; line-height: 1.2;">${escapeEmailHtml(k.value)}</div>
                  <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 4px;">${escapeEmailHtml(k.label)}</div>
                </td>`
              )
              .join('')}
          </tr>
        </table>`
      : '';

  const sectionsHtml = (params.sections || [])
    .map(section => {
      const rowsHtml = (section.rows || [])
        .map(row => {
          const badgeStyle =
            row.status === 'PASS'
              ? 'background: #dcfce7; color: #166534; border: 1px solid #bbf7d0;'
              : row.status === 'FAIL'
                ? 'background: #fee2e2; color: #991b1b; border: 1px solid #fecaca;'
                : 'background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe;';
          const statusHtml = row.status
            ? `<span style="display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 10px; font-weight: 800; letter-spacing: 0.5px; ${badgeStyle}">${escapeEmailHtml(row.status)}</span>`
            : '';

          return `<tr>
            <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; vertical-align: top;">
              <div style="font-size: 13px; font-weight: 700; color: #0f172a;">${escapeEmailHtml(row.label)}</div>
              <div style="font-size: 12px; color: #475569; margin-top: 2px; line-height: 1.45;">${escapeEmailHtml(row.value)}</div>
            </td>
            <td align="right" style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; vertical-align: top; white-space: nowrap; width: 72px;">
              ${statusHtml}
            </td>
          </tr>`;
        })
        .join('');

      return `<div style="margin: 0 0 20px 0; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; background: #ffffff;">
        <div style="background: #f8fafc; padding: 10px 14px; border-bottom: 1px solid #e2e8f0; font-size: 12px; font-weight: 800; color: #1e293b; text-transform: uppercase; letter-spacing: 0.6px;">
          ${escapeEmailHtml(section.heading)}
        </div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse: collapse;">
          ${rowsHtml}
        </table>
      </div>`;
    })
    .join('');

  const notesHtml =
    Array.isArray(params.notes) && params.notes.length > 0
      ? `<div style="background: #f8fafc; border-left: 4px solid #2563eb; border-radius: 8px; padding: 14px 16px; margin: 18px 0 0 0;">
          <div style="font-size: 12px; font-weight: 800; color: #0f172a; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.4px;">Developer Notes</div>
          <ul style="margin: 0; padding-left: 18px; color: #334155; font-size: 12.5px; line-height: 1.55;">
            ${params.notes.map(n => `<li style="margin-bottom: 4px;">${escapeEmailHtml(n)}</li>`).join('')}
          </ul>
        </div>`
      : '';

  const ctaHtml = safePortalUrl
    ? `<div style="text-align: center; margin-top: 24px;">
        <a href="${escapeEmailHtml(safePortalUrl)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 11px 24px; border-radius: 10px; font-weight: 700; font-size: 13px;">
          Open App Portal →
        </a>
      </div>`
    : '';

  const mainContentHtml = `
    <div style="text-align: left;">
      ${safeSubtitle ? `<p style="font-size: 14px; color: #475569; margin: 0 0 18px 0; line-height: 1.55;">${safeSubtitle}</p>` : ''}
      ${kpiHtml}
      ${sectionsHtml}
      ${notesHtml}
      ${ctaHtml}
    </div>
  `;

  const htmlContent = buildEmailTemplate({
    title: params.title,
    preheader: params.subtitle || params.title,
    accentColor: '#2563eb',
    badgeText: params.summaryBadge || 'DEVELOPER DIAGNOSTICS',
    heroTitle: safeTitle,
    mainContentHtml,
    footerNote: `Sent strictly to Developer Account (${params.toEmail}). Not linked to school admin accounts.`
  });

  const textLines: string[] = [
    params.title,
    '='.repeat(Math.min(60, params.title.length)),
    ...(params.subtitle ? [params.subtitle, ''] : []),
    ...(params.kpis?.length ? [params.kpis.map(k => `${k.label}: ${k.value}`).join(' | '), ''] : []),
    ...(params.sections || []).flatMap(s => [
      `[${s.heading}]`,
      ...s.rows.map(r => `  - ${r.label}${r.status ? ` [${r.status}]` : ''}: ${r.value}`),
      ''
    ]),
    ...(params.notes?.length ? ['Developer Notes:', ...params.notes.map(n => `  * ${n}`), ''] : []),
    ...(safePortalUrl ? [`Portal: ${safePortalUrl}`] : [])
  ];

  return sendEmailMessage(
    {
      to: params.toEmail,
      subject: params.title,
      html: htmlContent,
      text: textLines.join('\n'),
      fromName: 'Pentric Developer Diagnostics'
    },
    options
  );
}

