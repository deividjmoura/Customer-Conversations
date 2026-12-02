# Aviso de conexão e autorização do WhatsApp

> ⚠️ **AVISO — MINUTA DESATUALIZADA, SEM REVISÃO JURÍDICA**
>
> Rascunho interno redigido para a fase de **somente leitura** do produto e ainda **não revisado por profissional habilitado**. O **código deste repositório já implementa** **pareamento de contas WhatsApp (Baileys), envio de mensagens, mídias e CRM**, com testes automatizados; **se e onde isso opera em produção não é afirmado por estes documentos** — as premissas, o escopo e as descrições podem não refletir nem o código atual nem a operação real.
>
> **Não publicar, assinar ou tratar como documento vigente.** Pendências gerais: [README](README.md) · [Checklist de revisão](LEGAL-REVIEW-CHECKLIST.md).
>
> **Neste documento, em especial:** a lista de compromissos “não enviará nem responderá mensagens” (Seção 1) e o texto de confirmação “visualização somente leitura… Nenhuma mensagem será enviada ou modificada” (Seção 7) contradizem o código atual (pareamento por código, envio de texto e mídias já implementados).

**Status:** modelo de interface. Não habilitar conexão real até aprovação técnica, contratual e jurídica.  
**Versão:** 0.1-draft

## 1. Texto curto para a tela de conexão

### Conectar uma conta do WhatsApp

A conexão permitirá que a organização autorizada visualize e acompanhe conversas relacionadas ao atendimento comercial, para fins de organização e avaliação da qualidade do atendimento.

**O que poderá ser tratado**
- número e identificadores da conta conectada;
- nomes, números e identificadores dos participantes;
- conteúdo e horários das mensagens disponíveis;
- metadados necessários para organizar conversas;
- mídias, somente se a funcionalidade for habilitada e informada separadamente.

**O que a plataforma não fará**
- não enviará nem responderá mensagens;
- não iniciará conversas;
- não editará, apagará, reagirá ou encaminhará mensagens;
- não assumirá o controle da conta para conversar em seu nome.

**Atenção:** informar seu número não conecta a conta. Se a integração aprovada exigir autenticação, será apresentada uma etapa separada, com explicação do método e das permissões solicitadas. Não compartilhe códigos de verificação ou senhas com administradores.

A organização responsável deverá informar aos vendedores e demais titulares como os dados serão utilizados, quem terá acesso e por quanto tempo serão mantidos. Consulte a Política de Privacidade e o canal de atendimento [LINK/E-MAIL].

## 2. Confirmações separadas

Não usar uma única caixa pré-marcada para agrupar consentimentos diferentes. A interface deve apresentar confirmações separadas, conforme o caso:

**Autorização do titular da conta**
- [ ] Confirmo que sou titular ou representante autorizado da conta que pretendo conectar e autorizo a vinculação técnica descrita nesta tela.

**Ciência do tratamento**
- [ ] Confirmo que recebi e pude consultar as informações sobre os dados tratados, finalidades, acessos, retenção, desconexão e canal para exercer meus direitos.

A segunda confirmação registra ciência, não transforma automaticamente todo tratamento de dados de clientes em consentimento válido. Se o controlador optar por usar consentimento como base legal, deverá obter manifestação específica, livre, informada e inequívoca dos titulares pertinentes, sem condicionar serviços desnecessários.

Botão: **Continuar para autenticação**  
Ação secundária: **Cancelar**

## 3. Registro de evidência

Quando a autorização for juridicamente adequada e efetivamente necessária, registrar:
- identificador do usuário autenticado;
- organização e conta conectada;
- versão integral do aviso exibido;
- texto e versão de cada confirmação;
- data/hora UTC e fuso apresentado;
- resultado da autenticação e identificador técnico não secreto;
- origem e método de conexão;
- revogação/desconexão e data/hora.

Não registrar senha, código de uso único, QR Code reutilizável, token em texto claro ou conteúdo excessivo em logs.

## 4. Desconexão e revogação

A tela deve oferecer ação clara para desconectar. A desconexão deve:
1. revogar ou invalidar a credencial/sessão sob controle da aplicação;
2. impedir novas sincronizações;
3. registrar a ação de auditoria;
4. informar se os dados já importados serão mantidos, exportados ou excluídos, com link para a política aplicável;
5. permitir ao administrador solicitar exclusão conforme contrato e legislação.

Revogar autorização para conexão não elimina automaticamente outras bases legais de retenção. Avaliar separadamente cada finalidade.

## 5. Requisitos de UX e segurança

- Nunca sugerir que digitar o telefone conclui a conexão.
- Explicar claramente o método de autenticação antes de abrir QR Code ou fluxo externo.
- Nunca pedir que o usuário envie código de verificação ao suporte.
- Não mostrar QR Code em logs, analytics ou ferramentas de gravação de sessão.
- Não armazenar sessão ou segredo no localStorage, sessionStorage ou bundle do navegador.
- Não iniciar sincronização antes da autorização e da validação do escopo.
- Exibir organização, número parcialmente mascarado e permissões concedidas.
- Não habilitar conexão com método cuja conformidade com os termos do provedor não tenha sido aprovada.

## 6. Nota sobre a autorização do vendedor

A autorização do vendedor para conectar a própria conta não substitui:
- a definição da base legal pelo controlador para tratar dados de clientes e outros participantes;
- o dever de transparência perante esses participantes;
- as regras trabalhistas, contratuais e internas aplicáveis ao monitoramento de comunicações;
- a análise dos termos do WhatsApp/Meta e dos direitos de terceiros.

O cliente deve documentar a necessidade, proporcionalidade, transparência, acesso restrito e salvaguardas do monitoramento.

## 7. Texto de confirmação após conexão

“Conta vinculada. A plataforma está configurada para visualização somente leitura. Nenhuma mensagem será enviada ou modificada por esta aplicação. Você pode desconectar a conta nas configurações.”

Exibir somente após a conexão ser tecnicamente confirmada. Não usar essa mensagem em uma tela de demonstração ou antes da autenticação.
