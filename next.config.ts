import type { NextConfig } from "next";
import packageJson from "./package.json";

const nextConfig: NextConfig = {
  // Versão exibida no rodapé da sidebar e id do deploy (Vercel) embutido no código: a tela compara com /api/versao e
  // avisa quando sai versão nova (src/lib/version.ts). Fora da Vercel fica "local" e o aviso não existe.
  // Sem os ids (variáveis de sistema da Vercel desligadas) fica "local" e o aviso não existe; nada de carimbo por
  // Date.now(): o config é avaliado mais de uma vez no build e servidor e cliente divergiriam.
  env: { NEXT_PUBLIC_APP_VERSION: packageJson.version, NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local" },
  // pdfkit lê as fontes padrão (data/*.afm) via __dirname: precisa rodar fora do bundle do servidor. node-forge (leitura
  // do certificado .pfx do Bradesco) detecta o ambiente em tempo de execução: também fica fora do bundle.
  serverExternalPackages: ["pdfkit", "exceljs", "node-forge"],
  // Server Actions aceitam até 1 MB por padrão. A importação da planilha de cadastro de produtos envia o .xlsx (até
  // 1,5 MB, conferido na tela e no servidor em src/server/products/import/workbook.ts) mais a sobra do multipart.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  // Portal do Cliente (D31): o token está na URL — nada em cache (proxy/CDN/navegador), nada indexado e nenhum
  // Referer para links externos (PDF do boleto, wa.me). Portal do Contador: sem cache compartilhado e sem indexação.
  async headers() {
    return [
      // Portal do Contador: páginas autenticadas de um público externo — nunca em cache compartilhado, nunca indexadas.
      {
        source: "/portal-contador/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      // App do cliente do escritório (AppInter): nada indexado, e o convite no endereço não vai no Referer. As páginas já
      // saem sem cache (são da pessoa); o ícone, a logo e o manifesto dizem o próprio.
      {
        source: "/app/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      // Públicos pelo token do endereço: nada em cache, nada indexado e o endereço não vai no Referer.
      ...["/portal/:path*", "/compartilhado/:path*", "/cobranca/:path*"].map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      })),
    ];
  },
};

export default nextConfig;
