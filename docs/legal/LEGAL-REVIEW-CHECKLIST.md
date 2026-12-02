# Checklist de revisão jurídica e liberação

**Não publicar nem habilitar dados reais até que os itens críticos estejam resolvidos.**

> ⚠️ **Item desatualizado:** a verificação da seção C “Não há envio, resposta, início, edição, exclusão, reação ou encaminhamento de mensagens” reflete a fase somente-leitura dos rascunhos — o código atual já implementa envio de mensagens e mídias; reescrever o critério na revisão jurídica (envio controlado, automação não oficial e riscos assumidos).

## A. Identidade e governança
- [ ] Razão social, CNPJ, endereço e domínio oficiais definidos.
- [ ] Canal de suporte e canal de privacidade ativos.
- [ ] Encarregado nomeado ou dispensa legal devidamente avaliada e documentada.
- [ ] Papéis de controlador/operador avaliados por operação.
- [ ] Registro das operações de tratamento preparado.
- [ ] Responsáveis internos por privacidade, segurança e incidentes definidos.

## B. Finalidade e base legal
- [ ] Finalidades específicas documentadas.
- [ ] Base legal definida para cada finalidade e categoria de titular.
- [ ] Legítimo interesse, se utilizado, acompanhado de teste de balanceamento documentado.
- [ ] Consentimento não é tratado como autorização genérica para todas as conversas.
- [ ] Monitoramento de empregados avaliado sob LGPD e legislação trabalhista.
- [ ] Tratamento de dados sensíveis e de crianças/adolescentes excluído ou submetido a avaliação específica.
- [ ] Avisos aos vendedores e clientes preparados e disponibilizados no momento adequado.

## C. WhatsApp e integração
- [ ] Método de integração definido e validado com os termos vigentes do WhatsApp/Meta.
- [ ] Risco de bibliotecas não oficiais e automação de WhatsApp Web avaliado e aprovado por escrito, ou alternativa oficial escolhida.
- [ ] Escopos/permissões mínimos documentados.
- [ ] Processo de autenticação e desconexão testado.
- [ ] A conexão não depende apenas da digitação de um número.
- [ ] Não há envio, resposta, início, edição, exclusão, reação ou encaminhamento de mensagens.
- [ ] Sessões e tokens não são expostos ao navegador nem aos logs.
- [ ] Procedimento de revogação e incidente de conta definido.

## D. Segurança e arquitetura
- [ ] RLS e isolamento entre organizações testados.
- [ ] Autorização verificada no servidor em todas as rotas e operações.
- [ ] Chaves privilegiadas somente no backend.
- [ ] MFA para perfis privilegiados avaliado/ativado.
- [ ] Logs minimizados e protegidos.
- [ ] Backup e restauração testados.
- [ ] Exportação e exclusão testadas inclusive em storage e backups.
- [ ] Suboperadores, países e transferências internacionais mapeados.
- [ ] Plano de resposta a incidentes testado.
- [ ] Testes de segurança e revisão de dependências executados.

## E. Retenção e direitos
- [ ] Prazo por categoria aprovado e implementável.
- [ ] Processo de desconexão distinto de exclusão explicado.
- [ ] Fluxo de acesso, correção, oposição, eliminação e demais direitos definido.
- [ ] Canal e prazo de atendimento interno compatíveis com prazos legais.
- [ ] Procedimento de exportação e encerramento contratual definido.
- [ ] Retenção legal e exceções documentadas.

## F. Contratos e publicação
- [ ] Termos de Uso revisados.
- [ ] Política de Privacidade revisada.
- [ ] Aviso de conexão revisado.
- [ ] DPA negociado e anexos preenchidos.
- [ ] Política de Segurança aprovada e controles efetivamente implantados.
- [ ] Política de Retenção e Exclusão preenchida com prazos reais.
- [ ] Política de Uso Aceitável revisada.
- [ ] Suboperadores e cookies divulgados corretamente.
- [ ] Data de vigência, versão e processo de atualização definidos.
- [ ] Revisão por advogado com experiência em proteção de dados e, quando aplicável, direito do trabalho concluída.

## Decisões que não devem ser inventadas

1. Nome empresarial e CNPJ do fornecedor.
2. Quem será o controlador em cada operação.
3. Se o produto aceitará WhatsApp pessoal, Business ou apenas API oficial.
4. Método técnico de conexão e compatibilidade com termos do provedor.
5. Prazo de retenção de mensagens, mídias, logs e backups.
6. País/região real de hospedagem e transferências internacionais.
7. Lista de suboperadores.
8. Canal de direitos dos titulares e encarregado.
9. Regras comerciais, suporte, cancelamento e foro.
10. Se haverá análises automatizadas, IA, scoring ou perfilamento. Por padrão, não habilitar sem nova avaliação.

---
**Critério de lançamento:** todos os itens críticos devem ter responsável, evidência e aprovação. Um documento escrito não substitui controles técnicos nem conformidade real.
