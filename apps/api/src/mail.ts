import nodemailer from 'nodemailer';
import { config } from './config.ts';

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
export const mailEnabled = !!transport;
/** Sends when SMTP is configured. Returns whether it was handed to the mail server; callers must not claim more. */
export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  if (!transport) return false;
  try { await transport.sendMail({ from: config.mailFrom, to, subject, text }); return true; } catch (e: any) { console.error('mail failed:', e.message); return false; }
}
