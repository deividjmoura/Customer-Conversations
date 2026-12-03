# Plano de Resposta a Incidentes de Segurança — Customer Conversations

> **Nota de transparência (minuta operacional):** procedimento estruturado para detecção, contenção, erradicação e comunicação de incidentes de segurança envolvendo o **Customer Conversations**, sujeito a revisão jurídica antes de operação comercial em escala.

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Responsável pela coordenação inicial (Fornecedor):** Deivid de Jesus de Moura — 69.987.201 DEIVID DE JESUS DE MOURA (CNPJ 69.987.201/0001-20)  
**Canal oficial para reporte de incidentes e comunicação com clientes:** servicosdegestaoqradmin@gmail.com

---

## 1. Objetivo e escopo

Estabelecer ações rápidas, rastreáveis e proporcionais para responder a eventos adversos confirmados ou sob suspeita fundamentada que afetem a confidencialidade, integridade, disponibilidade ou isolamento multi-tenant de dados tratados no **Customer Conversations**.

Exemplos de eventos cobertos:
- falha ou contorno de política RLS/autorização que permita acesso entre organizações distintas;
- exposição acidental de variáveis secretas (`SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_SERVICE_TOKEN` ou credenciais de nuvem);
- comprometimento de sessão WhatsApp no serviço conector ou acesso indevido ao bucket privado `whatsapp-media`;
- indisponibilidade prolongada decorrente de ataque ou corrupção de dados;
- incidente relevante comunicado por suboperador de infraestrutura (Supabase, Railway ou provedor SMTP).

---

## 2. Fluxo de resposta em seis etapas

### 2.1. Recebimento e registro inicial
- Registrar imediatamente data/hora UTC da detecção, origem do alerta, serviços envolvidos, sintomas observados e primeiras evidências técnicas.
- Preservar logs relevantes sem gravar novos dados sensíveis desnecessários.

### 2.2. Triagem e classificação de severidade
- Distinguir falsos positivos ou vulnerabilidades sem exploração de incidentes reais com impacto sobre dados pessoais.
- Identificar quais organizações (*tenants*), conexões WhatsApp, categorias de dados e titulares podem ter sido atingidos.

### 2.3. Contenção imediata
Conforme a natureza do evento, aplicar imediatamente as medidas cabíveis:
- rotacionar `WHATSAPP_SERVICE_TOKEN`, chaves de API/serviço no Supabase e credenciais de deploy na Railway;
- desconectar ou redefinir sessões Baileys afetadas;
- revogar sessões ativas no Supabase Auth e convites pendentes suspeitos;
- bloquear rotas ou colocar o serviço em manutenção preventiva caso exista risco de acesso cruzado entre organizações.

### 2.4. Investigação de causa raiz e correção
- Reproduzir o vetor técnico em ambiente isolado (nunca executando testes destrutivos em produção);
- Desenvolver correção definitiva acompanhada de teste regressivo automatizado (unitário e/ou `supabase/rls-audit/`);
- Validar o CI completo antes da publicação em produção.

### 2.5. Notificação às Empresas Clientes, ANPD e titulares
- **Quando o incidente atingir dados operacionais de Empresas Clientes (Fornecedor como Operador):** notificar os administradores das organizações afetadas **sem demora injustificada** pelo e-mail administrativo cadastrado, informando natureza do evento, dados potencialmente envolvidos, medidas de contenção adotadas e recomendações práticas, para que a Controladora avalie suas obrigações legais.
- **Quando o incidente atingir dados sob Controladoria independente do Fornecedor e puder acarretar risco ou dano relevante aos titulares:** cumprir a comunicação à Autoridade Nacional de Proteção de Dados (ANPD) e aos titulares afetados nos termos do art. 48 da LGPD e da Resolução CD/ANPD nº 15/2024 (prazo geral de **3 dias úteis** contados do conhecimento de incidente com risco ou dano relevante, observadas as regras específicas aplicáveis a agentes de pequeno porte vigentes na data do evento).

### 2.6. Revisão pós-incidente
- Consolidar linha do tempo, causa raiz, eficácia da contenção e ações preventivas permanentes na documentação técnica do repositório.

---

## 3. Referência regulatória oficial

- Autoridade Nacional de Proteção de Dados (ANPD) — Comunicado de Incidente de Segurança (CIS): `https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis`
