import { shortAppName } from "@/domain/partners/client-app";
import { saveAppAction } from "@/server/accountant-portal/client-app-actions";
import { AppSettings } from "@/components/portal-contador/app-settings";
import type { ViewProps } from "./view";

/** Nome mais comprido que isto não cabe no topo do app. */
const NAME_MAX = 40;

/** Nome, logo, cor e endereço do app. Antes de ele existir, é aqui que se cria. */
export function AjustesView({ ctx, home }: ViewProps) {
  const { office } = ctx;
  return <AppSettings key={home.app?.slug ?? "novo"} officeId={office.id} app={home.app} suggested={{ name: shortAppName(office.name, NAME_MAX), whatsapp: office.phone ?? "" }} base={home.base} save={saveAppAction} />;
}
