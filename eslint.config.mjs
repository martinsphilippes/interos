import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Portal do Contador (público parceiro): telas, componentes e APIs do portal só leem dados pela camada escopada por
  // escritório (src/server/accountant-portal) e só usam a sessão do parceiro (src/server/auth/partner-session). Nada do
  // shell interno, das buscas, das notificações ou dos módulos internos; o check:access confere as guardas.
  {
    files: ["src/app/(contador)/**/*.{ts,tsx}", "src/components/portal-contador/**/*.{ts,tsx}", "src/app/api/portal-contador/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^@/server/(?!accountant-portal/|auth/partner-session$)",
              message: "Portal do Contador: dados só por src/server/accountant-portal (escopo do escritório) e sessão só por src/server/auth/partner-session.",
            },
            {
              regex: "^@/components/(?!ui/|auth/|files/|portal-contador/|layout/(?:page-container|app-error-view|logo)$)",
              message: "Portal do Contador: componentes internos (shell, busca, notificações, módulos) não entram no portal. Use ui/, auth/, files/ ou portal-contador/.",
            },
            {
              regex: "^(?:\\.\\./)+(?:.*/)?(?:server|components)/",
              message: "Portal do Contador: importe pelo alias @/ (as fronteiras do portal são conferidas por ele).",
            },
          ],
        },
      ],
    },
  },
  // Camada de dados do portal: só scope.ts fala com o banco (filtro por escritório em toda consulta); os demais
  // arquivos de src/server/accountant-portal leem pelos helpers dele (listOwn/getOwn e os que vierem).
  {
    files: ["src/server/accountant-portal/**/*.ts"],
    ignores: ["src/server/accountant-portal/scope.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?:@/server/|\\.\\./)(?:db|docdb)$",
              message: "Portal do Contador: leia e grave pelo escopo do escritório (src/server/accountant-portal/scope.ts), nunca pelo banco direto.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
