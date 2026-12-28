/**
 * Portal do Contador — o relatório do escritório como e-mail (seção 8.3): HTML de tabelas com estilo na própria marca
 * (o que Gmail, Outlook e celular entendem) e a versão em texto. Sem imagem: nada depende de "exibir imagens". Os
 * comentários `[if mso]` limitam a largura no Outlook do Windows, que ignora `max-width`.
 */
import type { OfficeReport, ReportTone } from "@/domain/partners/office-reports";

const INK = "#0b1f3a";
const MUTED = "#52637d";
const LINE = "#dbe4f0";
const LINK = "#b0430a";
const TONES: Record<ReportTone, string> = { ruim: "#b42318", atencao: "#8a5a00", bom: "#166534" };
const REPORTS_PAGE = "/portal-contador/relatorios";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const moreText = (n: number) => (n === 1 ? "e mais 1" : `e mais ${n.toLocaleString("pt-BR")}`);
const footerText = (report: OfficeReport) => `Você recebe este e-mail porque ele está ligado para você em Relatórios, no portal do escritório ${report.officeName}. Para parar, desligue lá.`;

export interface ReportEmail {
  subject: string;
  text: string;
  html: string;
}

/** `baseUrl`: endereço do portal, sem barra no fim; sem ele, o e-mail sai sem links. */
export function reportEmail(report: OfficeReport, baseUrl: string | null): ReportEmail {
  return { subject: report.subject, text: toText(report, baseUrl), html: toHtml(report, baseUrl) };
}

function toText(report: OfficeReport, baseUrl: string | null): string {
  const out = [report.title, `${report.officeName} · ${report.period}`, ""];
  for (const t of report.tiles) out.push(`${t.label}: ${t.value}`);
  for (const s of report.sections) {
    out.push("", s.title.toUpperCase());
    for (const l of s.lines) out.push(`- ${[l.title, l.detail, l.end].filter(Boolean).join(" · ")}`);
    if (s.more) out.push(`  ${moreText(s.more)}`);
    if (baseUrl) out.push(`${s.link.label}: ${baseUrl}${s.link.href}`);
  }
  out.push("", footerText(report));
  if (baseUrl) out.push(`${baseUrl}${REPORTS_PAGE}`);
  return out.join("\n");
}

function tilesHtml(report: OfficeReport): string {
  const { tiles } = report;
  if (!tiles.length) return "";
  // Quatro números viram duas linhas de dois: cabem no celular.
  const perRow = tiles.length === 4 ? 2 : tiles.length;
  const cells = tiles.map(
    (t) =>
      `<td width="${Math.floor(100 / perRow)}%" valign="top" style="padding:12px;border:1px solid ${LINE}"><div style="font-size:26px;line-height:32px;font-weight:bold;color:${t.tone ? TONES[t.tone] : INK}">${esc(t.value)}</div><div style="font-size:13px;line-height:18px;color:${MUTED}">${esc(t.label)}</div></td>`,
  );
  const rows = Array.from({ length: Math.ceil(cells.length / perRow) }, (_, i) => `<tr>${cells.slice(i * perRow, (i + 1) * perRow).join("")}</tr>`);
  return `<tr><td style="padding:20px 24px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows.join("")}</table></td></tr>`;
}

function sectionsHtml(report: OfficeReport, baseUrl: string | null): string {
  return report.sections
    .map((s) => {
      const lines = s.lines.map(
        (l) =>
          `<tr><td valign="top" style="padding:10px 12px 10px 0;border-top:1px solid ${LINE}"><div style="font-size:15px;line-height:20px;font-weight:bold;color:${INK}">${esc(l.title)}</div>${l.detail ? `<div style="font-size:13px;line-height:18px;color:${MUTED}">${esc(l.detail)}</div>` : ""}</td><td valign="top" align="right" style="padding:10px 0;border-top:1px solid ${LINE};font-size:13px;line-height:20px;white-space:nowrap;color:${l.tone ? TONES[l.tone] : MUTED}">${esc(l.end ?? "")}</td></tr>`,
      );
      const more = s.more ? `<span style="color:${MUTED}">${moreText(s.more)} · </span>` : "";
      const link = baseUrl ? `${more}<a href="${esc(baseUrl + s.link.href)}" target="_blank" rel="noopener" style="color:${LINK};font-weight:bold">${esc(s.link.label)}</a>` : s.more ? `<span style="color:${MUTED}">${moreText(s.more)}</span>` : "";
      return `<tr><td style="padding:20px 24px 0"><h2 style="margin:0 0 8px;font-size:17px;line-height:22px;color:${INK}">${esc(s.title)}</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${lines.join("")}</table>${link ? `<p style="margin:4px 0 0;font-size:14px;line-height:24px">${link}</p>` : ""}</td></tr>`;
    })
    .join("");
}

function toHtml(report: OfficeReport, baseUrl: string | null): string {
  const preview = report.tiles.map((t) => `${t.label}: ${t.value}`).join(" · ") || report.sections.map((s) => s.title).join(" · ");
  const footer = `${esc(footerText(report))}${baseUrl ? ` <a href="${esc(baseUrl + REPORTS_PAGE)}" target="_blank" rel="noopener" style="color:${MUTED}">Abrir Relatórios</a>` : ""}`;
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(report.subject)}</title></head>
<body style="margin:0;padding:0;background:#eef2f8;color:${INK};font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8"><tr><td align="center" style="padding:16px 8px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};text-align:left">
<tr><td style="padding:20px 24px;background:${INK};border-top:4px solid #f26a21"><div style="font-size:13px;line-height:18px;color:#b7c6dc">${esc(report.officeName)}</div><h1 style="margin:2px 0;font-size:22px;line-height:28px;color:#ffffff">${esc(report.title)}</h1><div style="font-size:14px;line-height:20px;color:#dbe4f0">${esc(report.period)}</div></td></tr>
${tilesHtml(report)}${sectionsHtml(report, baseUrl)}
<tr><td style="padding:24px;font-size:12px;line-height:18px;color:${MUTED}">${footer}<br>Portal do Contador · Intercert</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}
