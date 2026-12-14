import nodemailer from 'nodemailer';
import { query } from './db.mjs';

export function getEmailProviderStatus() {
  if (process.env.RESEND_API_KEY) {
    return { configured: true, provider: 'resend' };
  }
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    return { configured: true, provider: 'smtp' };
  }
  return { configured: false, provider: 'none' };
}

async function getEmailSettings() {
  try {
    const { rows } = await query(`SELECT value FROM system_settings WHERE key = 'email_config' LIMIT 1`);
    return rows[0]?.value || {};
  } catch {
    return {};
  }
}

export async function sendEmail({ to, subject, text, html, attachments = [] }) {
  const status = getEmailProviderStatus();
  const cfg = await getEmailSettings();
  const senderName = cfg.senderName || 'Africa Workforce Training & Development (AWTD)';
  const senderEmail = process.env.EMAIL_FROM || cfg.senderEmail || 'info@awtd.org';
  const replyTo = cfg.replyToEmail || senderEmail;
  const fromAddress = senderEmail.includes('<') ? senderEmail : `${senderName} <${senderEmail}>`;

  if (!status.configured) {
    return {
      status: 'not_configured',
      provider: 'none',
      messageId: null,
      note: 'Outbound email provider (RESEND_API_KEY or SMTP credentials) is not yet configured in environment variables; communication logged inside portal.'
    };
  }

  try {
    if (status.provider === 'resend') {
      const payload = {
        from: fromAddress,
        to: Array.isArray(to) ? to : [to],
        reply_to: replyTo,
        subject,
        text: text || '',
        html: html || `<p>${String(text || '').replace(/\n/g, '<br>')}</p>`
      };
      if (attachments.length > 0) {
        payload.attachments = attachments.map((att) => ({
          filename: att.filename,
          content: Buffer.isBuffer(att.content) ? att.content.toString('base64') : att.content
        }));
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'resend',
          messageId: null,
          error: json.message || `Resend HTTP ${res.status}`
        };
      }
      return { status: 'sent', provider: 'resend', messageId: json.id || null };
    }

    // SMTP via nodemailer
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true' || Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    });

    const info = await transporter.sendMail({
      from: fromAddress,
      replyTo,
      to,
      subject,
      text: text || '',
      html: html || `<p>${String(text || '').replace(/\n/g, '<br>')}</p>`,
      attachments: attachments.map((att) => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType
      }))
    });

    return { status: 'sent', provider: 'smtp', messageId: info.messageId || null };
  } catch (err) {
    console.error('[email] Send error:', err.message);
    return {
      status: 'failed',
      provider: status.provider,
      messageId: null,
      error: err.message
    };
  }
}
