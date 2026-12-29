# Integração de ponto eletrônico (PontoGO / Intercert Ponto)

Situação (29/12/2026): **tela pronta com dados simulados**. O conector real depende da chave de parceiro do PontoGO.

## Onde fica

- **Customer Success › Ponto eletrônico** (`/cs/ponto`, tela `cs.ponto` do catálogo de acessos): lista das empresas
  do ponto, com plano e uso, uso em 7 dias, solicitações pendentes, fechamento do mês, assinatura e ligação com o
  cliente do INTEROS. Indicadores: empresas, colaboradores ativos, no limite do plano (≥ 90%), pouco uso (< 50% em
  7 dias) e solicitações pendentes.
- **Empresa** (`/cs/ponto/[id]`): abas Resumo, Colaboradores, Marcações, Solicitações, Ocorrências, Fechamentos,
  Horas e banco, Arquivos, Plano e assinatura, Histórico. `?visao=contador` mostra o mesmo cliente como o escritório
  contábil veria no Portal do Contador (`toAccountantView`).
- **Configuração** (`/cs/ponto/configuracao`, seção `cs.ponto.configuracao.ver`, gestores): conexão, presença da
  chave (`PONTOGO_PARTNER_KEY`), frequência e empresas sem cliente.

## Código

- `src/domain/ponto/types.ts`: tipos do que a API traz e as regras puras (resumo, limite, pouco uso, fechamento,
  visão do contador).
- `src/domain/ponto/sample.ts`: dados simulados (fictícios, marcados "exemplo").
- `src/server/ponto/source.ts`: fonte dos dados; hoje sempre `simulacao`.
- Testes: `tests/ponto/ponto.test.ts`.

## Regras de dados (LGPD)

- Nunca trazer foto, biometria ou localização exata; da marcação só fica se foi dentro da área.
- Visão do contador: sem "Folha" autorizada pelo próprio cliente (decisão D3), nenhum dado de pessoa; com "Folha",
  CPF mascarado, sem área, sem ocorrências de localização, sem plano, valores e histórico interno.
- Arquivos (espelho, AFD, AEJ, eventos para folha) são gerados na hora pelo ponto e não ficam guardados.

## API do PontoGO (resumo da análise de 20/12/2026)

- Documentação: https://documenter.getpostman.com/view/18069846/UV5c9aPZ (128 chamadas em 26 grupos).
- Autenticação: header `Authorization` com a chave do parceiro; `company-token-pg` por empresa na URL (tratar como
  segredo, cifrado no cofre, nunca em log).
- Sem webhooks para nós: o INTEROS busca (resumo periódico; o que é pesado, sob demanda).
- Cuidados: respostas grandes, chamadas incompletas na documentação, sem versão; a documentação pública expõe chaves
  que parecem reais (pedir rotação ao PontoGO).

## Próximas fases

1. Conector real (somente leitura): chave no servidor, ligação empresa ↔ cliente pelo CNPJ, atualização periódica,
   "Abrir painel do Ponto" auditado, alertas de limite do plano e pouco uso no CS.
2. Portal do Contador: submódulo "Ponto e folha" com a mesma visão do contador.
3. Criar, mudar e desativar o plano no ponto a partir do contrato.

Pendências com o PontoGO: chave própria da Intercert, ambiente de teste, lista das empresas ativas (CNPJ e token),
limites de uso, webhooks e termo de tratamento de dados.
