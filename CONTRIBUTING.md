# Guia de Contribuição, Changelog e Releases

Este documento orienta como desenvolver alterações, manter o `CHANGELOG.md`, atualizar versões semânticas e publicar releases formais no repositório `deividjmoura/Customer-Conversations`.

---

## 1. Fluxo de trabalho em branches e Pull Requests

**Leitura obrigatória:** antes de iniciar qualquer tarefa, todo agente deve seguir a [Política de desenvolvimento — orçamento zero](docs/development-policy-zero-budget.md). Ela prevalece sobre qualquer sugestão de criar ambientes ou serviços adicionais.

1. Sempre crie uma branch dedicada a partir da `main` atualizada.
2. Não misture correções independentes (por exemplo, ajustes visuais mobile em andamento em outra PR) no mesmo conjunto de arquivos.
3. Nunca versione credenciais, arquivos `.env.local`, volumes do Baileys, chaves `service_role` ou dados reais de clientes.
4. Toda migration em `supabase/migrations/` deve ser **aditiva**, usar o próximo prefixo livre após o maior já registrado e vir acompanhada de verificação de privilégios (`anon`, `authenticated`, `service_role`) e isolamento multi-tenant (`supabase/rls-audit/`). O histórico atual contém duas migrations distintas com prefixo `0040`; elas são preservadas em sua ordem remota timestampada. Não renumerar, sobrescrever ou ordenar por nome esses arquivos. A próxima migration desta linha é `0046` (após `0045_outbound_text_unknown_state.sql`).

---

## 2. Como registrar mudanças no `CHANGELOG.md`

Adotamos o padrão [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/):

- Toda Pull Request deve registrar suas entregas objetivas dentro de `## [Unreleased]`.
- Utilize apenas as seções aplicáveis:
  - `### Added` — novas funcionalidades, rotas, migrations ou documentos;
  - `### Changed` — evoluções de comportamento, fluxos ou documentação;
  - `### Fixed` — correções de defeitos verificados;
  - `### Removed` — recursos ou fluxos descontinuados;
  - `### Security` — endurecimentos de autenticação, autorização, RLS, cabeçalhos ou dependências.
- O script `npm run check:changelog` (executado no CI) valida que `## [Unreleased]` possui entradas concretas em `Added`, `Changed` e `Security` e rejeita marcações provisórias (`TODO`, `TBD` ou equivalentes).
- Não anuncie em uma versão fechada funcionalidades que ainda não tenham sido integradas à `main`.

---

## 3. Versionamento Semântico (`SemVer`)

A versão em `package.json` (e, quando aplicável ao conector, `whatsapp-service/package.json`) segue `MAJOR.MINOR.PATCH`:

- **PATCH (`0.1.x`):** correções de bugs, ajustes visuais pontuais ou endurecimentos internos compatíveis;
- **MINOR (`0.x.0`):** novas capacidades de produto (como novo fluxo de autenticação, novas rotas públicas ou novas migrations aditivas) enquanto o projeto estiver na série `0.y.z` ou de forma retrocompatível a partir de `1.0.0`;
- **MAJOR (`x.0.0`):** marco de estabilidade comercial plena (`1.0.0`) ou mudanças incompatíveis de arquitetura/contrato.

---

## 4. Checklist obrigatório antes de abrir PR ou publicar release

Execute localmente:

```bash
npm run check:changelog
npm run lint
npm run typecheck
npm test
npm --prefix whatsapp-service test
npm run audit
npm run build
```

E aguarde os três jobs do GitHub Actions ficarem verdes na PR:
- `Typecheck, tests & build`
- `Baileys service tests`
- `PostgreSQL 17 multi-tenant / migration audit`

---

## 5. Como preparar e publicar um Release no GitHub

> **Regra de ouro:** nunca sobrescreva nem mova uma tag Git existente (`git tag -l` / `gh release list`) e **nunca publique um release de código que ainda não esteja integrado à `main` com CI verde**.

1. Verifique as tags existentes:
   ```bash
   git fetch --tags
   git tag -l
   gh release list
   ```
2. Em uma PR de preparação de release (ou no fechamento do ciclo):
   - Atualize `"version"` em `package.json` para a nova versão (ex.: `0.2.0`);
   - Mova os itens consolidados de `## [Unreleased]` para `## [0.2.0] - YYYY-MM-DD` com a data real de publicação, mantendo uma seção `## [Unreleased]` limpa para o ciclo seguinte (ou ajustando conforme o gate do CI);
   - Atualize os links de comparação no rodapé do `CHANGELOG.md`.
3. Somente **após o merge na `main` e conclusão com sucesso do workflow `CI` no commit da `main`**, crie a tag e o GitHub Release apontando explicitamente para o SHA validado da `main`:
   ```bash
   gh release create v0.2.0 \
     --target <sha-validado-da-main> \
     --title "v0.2.0 — <Título objetivo da entrega>" \
     --notes-file <arquivo-de-notas.md>
   ```
