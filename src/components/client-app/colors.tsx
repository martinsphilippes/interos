import { appTheme } from "@/domain/partners/client-app";

/**
 * As cores do escritório, junto da classe `client-app` (globals.css), que deixa a página clara. Valem na página inteira,
 * e não só dentro do app: as janelas são montadas fora dele. `appTheme` só devolve cores (#rrggbb).
 */
export function AppColors({ color }: { color?: string }) {
  const t = appTheme(color ?? "");
  const colors = `html:root:has(.client-app){--color-brand:${t.action};--color-brand-hover:${t.actionHover};--color-brand-active:${t.actionActive};--color-brand-fg:${t.action};--color-brand-soft:${t.soft};--color-brand-soft-hover:${t.softHover};--color-ring:${t.action};--app-brand:${t.brand};--app-on-brand:${t.onBrand}}`;
  return <style dangerouslySetInnerHTML={{ __html: colors }} />;
}
