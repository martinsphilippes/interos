import { appLogoImage } from "@/server/client-app/brand";

/** Logo do escritório, para o topo do app. */
export async function GET(_request: Request, { params }: { params: Promise<{ office: string }> }) {
  return appLogoImage((await params).office);
}
