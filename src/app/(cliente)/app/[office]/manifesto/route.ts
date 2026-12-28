import { appManifest } from "@/server/client-app/brand";

/** Manifesto de instalação, com o nome e o ícone do escritório. */
export async function GET(_request: Request, { params }: { params: Promise<{ office: string }> }) {
  return appManifest((await params).office);
}
