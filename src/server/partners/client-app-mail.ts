/**
 * AppInter — e-mails para o cliente do escritório (seção 8.5): convite, código, avisos e o resumo do dia. HTML de tabelas
 * com estilo na própria marca, na cor do escritório, e a versão em texto. Quem recebe vê o escritório, não a Intercert.
 */
import { appTheme, type ClientApp } from "@/domain/partners/client-app";
import type { EmailMessage } from "../integrations/providers";

const INK = "#0f172a";
const MUTED = "#475569";
const LINE = "#e2e8f0";
const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export interface AppMail {
  subject: string;
  title: string;
  lines: readonly string[];
  /** Código de entrada, em destaque. */
  code?: string;
  button?: { label: string; url: string };
  /** Por que a pessoa recebeu e como parar. */
  footer: string;
}

/** Mensagem pronta para `sendEmails`: assinada pelo escritório, com a resposta indo para ele. */
export function appEmail(app: Pick<ClientApp, "name" | "color">, to: string, mail: AppMail, replyTo: string | undefined): EmailMessage {
  return { to, subject: mail.subject, text: toText(app, mail), html: toHtml(app, mail), fromName: app.name, replyTo };
}

const toText = (app: Pick<ClientApp, "name">, m: AppMail): string => [m.title, "", ...m.lines, ...(m.code ? ["", m.code] : []), ...(m.button ? ["", `${m.button.label}: ${m.button.url}`] : []), "", app.name, "", m.footer].join("\n");

function toHtml(app: Pick<ClientApp, "name" | "color">, m: AppMail): string {
  const theme = appTheme(app.color);
  const lines = m.lines.map((l) => `<p style="margin:0 0 8px;font-size:16px;line-height:24px;color:${INK}">${esc(l) || "&nbsp;"}</p>`).join("");
  const code = m.code ? `<p style="margin:16px 0;font-size:34px;line-height:40px;font-weight:bold;letter-spacing:8px;color:${INK}">${esc(m.code)}</p>` : "";
  const button = m.button
    ? `<p style="margin:20px 0 8px"><a href="${esc(m.button.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 24px;border-radius:8px;background:${theme.action};color:#ffffff;font-size:16px;line-height:20px;font-weight:bold;text-decoration:none">${esc(m.button.label)}</a></p>`
    : "";
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;color:${INK};font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9"><tr><td align="center" style="padding:16px 8px">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINE};text-align:left">
<tr><td style="padding:16px 24px;background:${theme.brand};color:${theme.onBrand};font-size:18px;line-height:24px;font-weight:bold">${esc(app.name)}</td></tr>
<tr><td style="padding:24px 24px 16px"><h1 style="margin:0 0 12px;font-size:22px;line-height:28px;color:${INK}">${esc(m.title)}</h1>${lines}${code}${button}</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid ${LINE};font-size:13px;line-height:19px;color:${MUTED}">${esc(m.footer)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}
