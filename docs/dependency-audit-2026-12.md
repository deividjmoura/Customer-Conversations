# Auditoria da toolchain — issue #3

Data: 2026-12-03. Ambiente: Node 22.22.3; instalação limpa com npm 10.9.8.

## Diagnóstico

`npm audit --json` sobre o lockfile de base encontrou 8 pacotes afetados
(4 moderate, 2 high, 2 critical), em vez dos 10 do relato original:

| Caminho | Problema | Correção |
| --- | --- | --- |
| vitest → @vitest/mocker | GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8 | Vitest 4.1.12 |
| vitest | GHSA-5xrq-8626-4rwp | Vitest 4.1.12 |
| vitest → tinypool | GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr | Vitest 4 não usa tinypool |
| vitest → vite-node → vite / vitest → vite | bypass de arquivos e launch-editor (ver auditoria npm) | Vite 7.3.8 direto, compartilhado com Vitest |
| vite → esbuild | GHSA-67mh-4wv8-2f99 | esbuild 0.28.2 resolvido pelo npm |
| postcss / next → postcss | GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-fxqj-rqcc-2cmp, GHSA-r28c-9q8g-f849 | PostCSS 8.5.34 e override `$postcss` |

Havia um caminho **de produção**: Next → PostCSS 8.4.31. O override mantém
Next 15.5.29 e React 19, mas unifica PostCSS na versão corrigida. Não se fez
upgrade major de framework nem `npm audit fix --force`.

## Compatibilidade

- Vitest 2 → 4: todos os 316 testes existentes, em 40 arquivos, passam sem
  alterar expectativas, configuração de mocks, ambiente ou assertions.
- Vite 7 exige Node >=22.12 na linha 22; CI usa Node 22 atualizado.
- `@types/node` atualizado a 22.20.7 para satisfazer o peer de Vite.
- Vite está fixado explicitamente para evitar resolver uma versão major nova
  apenas por ser permitida pelo intervalo amplo do Vitest.
- O npm 10 encontrou um erro interno `edgesOut` ao resolver o upgrade inicial;
  npm 11 foi usado para essa resolução. O lockfile final é validado por
  **`npm ci` com npm 10**, sem flags de bypass de peers e sem editar hashes.

## Evidências locais

- `npm ci`: sucesso.
- `npm audit`: **0 vulnerabilidades** (incluindo dependências de produção).
- `npm test`: **40 arquivos / 316 testes aprovados**.
- `npm run typecheck`: aprovado.
- `npm run build`: aprovado, com Next 15.5.29 e PostCSS corrigido.
- `npm ls vitest vite esbuild postcss`: árvore válida, sem versões vulneráveis
  duplicadas nesses caminhos.

CI passa a executar `npm audit --audit-level=low` após instalar o lockfile.
Não existe script de lint neste repositório; o build está configurado para
pular ESLint. Não se apresenta lint como executado.

Nenhuma variável, migration, sessão, credencial ou volume de produção foi
alterado. Esta auditoria cobre a aplicação raiz; o serviço Baileys tem seu
próprio manifesto/lockfile e não foi alterado nesta manutenção.

## CI reproduzível do audit RLS

A primeira execução da PR #82 passou em web/build e serviço, mas falhou no
passo de instalação ad-hoc de `pg@8` do job PostgreSQL (antes de executar SQL).
Esse job desconsiderava o lockfile e reabria a resolução de peers de toda a
aplicação com `npm install --no-save --package-lock=false`. `pg@8.16.3` agora
é uma dependência de desenvolvimento travada no lockfile, e o job usa
`npm ci`, como o job web. Isso elimina a resolução não determinística no CI.
