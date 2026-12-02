-- =====================================================================
-- 0003_seed_demo.sql
-- DADOS DE DEMONSTRAÇÃO (FICTÍCIOS).
--
-- Estes dados são usados apenas para validar a interface e NÃO
-- representam mensagens reais do WhatsApp. Eles são claramente
-- rotulados na interface como "Dados de demonstração".
--
-- Para produção: remova este arquivo ou execute, após o deploy,
-- o script de limpeza documentado em SUPABASE.md (DELETE FROM
-- organizations WHERE slug = 'organizacao-demonstracao').
--
-- Idempotente: apaga a organização de demonstração (e, em cascata,
-- seus dados) antes de recriar.
-- =====================================================================

begin;

-- Trava de segurança: esta seed NUNCA pode rodar sobre uma base com dados
-- reais (conexões/conversas/mensagens fora da organização de demonstração).
-- Falhar aqui é preferível a injetar conversas fictícias em produção.
do $$
begin
  if exists (
    select 1
    from public.whatsapp_connections wc
    join public.organizations o on o.id = wc.organization_id
    where o.slug <> 'organizacao-demonstracao'
  ) or exists (
    select 1
    from public.customers c
    join public.organizations o on o.id = c.organization_id
    where o.slug <> 'organizacao-demonstracao'
  ) then
    raise exception 'demo_seed_blocked: existem dados reais nesta base; a seed 0003 não deve ser aplicada';
  end if;
end $$;

-- Remove dados de demonstração anteriores (cascade apaga filhos).
delete from public.organizations where slug = 'organizacao-demonstracao';

-- Organização de demonstração
with org as (
  insert into public.organizations (name, slug)
  values ('Organização Demonstração', 'organizacao-demonstracao')
  returning id
),

-- Vendedores
ins_sellers as (
  insert into public.sellers (organization_id, name, email, phone, avatar_url)
  select org.id, v.name, v.email, v.phone, v.avatar
  from org,
  (values
    ('Ana Souza',    'ana@empresa.com',    '+55 11 90000-0001', null),
    ('Bruno Lima',   'bruno@empresa.com',  '+55 11 90000-0002', null),
    ('Carla Mendes', 'carla@empresa.com',  '+55 11 90000-0003', null)
  ) as v(name, email, phone, avatar)
  returning id, name
),

-- Conexões WhatsApp (uma por vendedor)
ins_conn as (
  insert into public.whatsapp_connections
    (organization_id, seller_id, phone_number, account_type, connection_status)
  select org.id, s.id, c.phone, c.atype::public.whatsapp_account_type, 'connected'::public.whatsapp_connection_status
  from org
  cross join ins_sellers s
  cross join lateral (
    select v.phone, v.atype
    from (values
      ('Ana Souza',    '+55 11 90000-0001', 'personal'),
      ('Bruno Lima',   '+55 11 90000-0002', 'business'),
      ('Carla Mendes', '+55 11 90000-0003', 'personal')
    ) as v(name, phone, atype)
    where v.name = s.name
  ) c
  returning id, seller_id
),

-- Clientes
ins_customers as (
  insert into public.customers (organization_id, name, phone_number, avatar_url)
  select org.id, v.name, v.phone, null
  from org,
  (values
    ('João Silva',      '+55 21 90000-1001'),
    ('Maria Oliveira',  '+55 21 90000-1002'),
    ('Pedro Santos',    '+55 31 90000-1003'),
    ('Fernanda Costa',  '+55 11 90000-1004'),
    ('Lucas Pereira',   '+55 41 90000-1005'),
    ('Beatriz Almeida', '+55 51 90000-1006')
  ) as v(name, phone)
  returning id, name, phone_number
),

-- Conversas (mapeamento cliente -> vendedor -> conexão)
ins_conv as (
  insert into public.conversations
    (organization_id, customer_id, seller_id, whatsapp_connection_id, status, unread_count, last_message_at)
  select org.id, cust.id, sell.id, conn.id, m.status::public.conversation_status, m.unread, la.last_at
  from org
  cross join ins_customers cust
  cross join lateral (
    select v.sname, v.status, v.unread
    from (values
      ('João Silva',      'Ana Souza',    'open',     2),
      ('Maria Oliveira',  'Ana Souza',    'pending',  0),
      ('Pedro Santos',    'Bruno Lima',   'open',     1),
      ('Fernanda Costa',  'Bruno Lima',   'resolved', 0),
      ('Lucas Pereira',   'Carla Mendes', 'open',     3),
      ('Beatriz Almeida', 'Carla Mendes', 'closed',   0)
    ) as v(cname, sname, status, unread)
    where v.cname = cust.name
  ) m
  cross join lateral (
    select s.id from ins_sellers s where s.name = m.sname
  ) sell
  cross join lateral (
    select c.id from ins_conn c where c.seller_id = sell.id
  ) conn
  cross join lateral (
    select (now() - interval '1 day') as last_at
  ) la
  returning id, customer_id
)

-- Mensagens (demonstração, com datas distribuídas em dias diferentes)
insert into public.messages
  (organization_id, conversation_id, external_message_id, direction, message_type,
   content, media_filename, media_mime_type, status, sender_name, sent_at)
select org.id, conv.id, m.ext, m.dir::public.message_direction, m.mtype::public.message_type, m.content, m.fname, m.mime, m.status::public.message_status, m.sender, m.sent_at
from org
cross join ins_conv conv
cross join lateral (
  select c.name from ins_customers c where c.id = conv.customer_id
) cn
cross join lateral (
  select v.ext, v.dir, v.mtype, v.content, v.fname, v.mime, v.status, v.sender, v.sent_at
  from (values
    -- João Silva (Ana Souza)
    ('João Silva', 'demo-joao-1',  'inbound',  'text',     'Olá! Vi o anúncio do notebook e queria saber o preço.', null, null, 'read', 'João Silva', now() - interval '3 days' + interval '09:00'),
    ('João Silva', 'demo-joao-2',  'outbound', 'text',     'Bom dia, João! Claro, posso ajudar. O modelo básico sai por R$ 3.299.', null, null, 'read', 'Ana Souza', now() - interval '3 days' + interval '09:04'),
    ('João Silva', 'demo-joao-3',  'inbound',  'text',     'Tem em estoque?', null, null, 'read', 'João Silva', now() - interval '3 days' + interval '09:06'),
    ('João Silva', 'demo-joao-4',  'outbound', 'image',    'Foto do produto em estoque:', 'notebook-estoque.png', 'image/png', 'read', 'Ana Souza', now() - interval '3 days' + interval '09:10'),
    ('João Silva', 'demo-joao-5',  'inbound',  'text',     'Perfeito. Pode me enviar a nota fiscal?', null, null, 'read', 'João Silva', now() - interval '2 days' + interval '14:30'),
    ('João Silva', 'demo-joao-6',  'outbound', 'document', 'Segue o orçamento formal.', 'orcamento-joao.pdf', 'application/pdf', 'read', 'Ana Souza', now() - interval '2 days' + interval '14:35'),
    ('João Silva', 'demo-joao-7',  'inbound',  'audio',    null, 'audio-joao.ogg', 'audio/ogg', 'read', 'João Silva', now() - interval '1 day' + interval '08:15'),
    ('João Silva', 'demo-joao-8',  'outbound', 'text',     'Combinado, segue o link de pagamento no seu e-mail.', null, null, 'delivered', 'Ana Souza', now() - interval '1 day' + interval '08:20'),
    -- Maria Oliveira (Ana Souza)
    ('Maria Oliveira', 'demo-maria-1', 'inbound', 'text',  'Oi, a entrega é para São Paulo?', null, null, 'read', 'Maria Oliveira', now() - interval '2 days' + interval '11:00'),
    ('Maria Oliveira', 'demo-maria-2', 'outbound','text',  'Sim, Maria! Entregamos em todo o Brasil.', null, null, 'read', 'Ana Souza', now() - interval '2 days' + interval '11:03'),
    ('Maria Oliveira', 'demo-maria-3', 'inbound', 'video', null, 'video-produto.mp4', 'video/mp4', 'read', 'Maria Oliveira', now() - interval '2 days' + interval '11:20'),
    ('Maria Oliveira', 'demo-maria-4', 'inbound', 'text',  'Esse vídeo esclareceu tudo, obrigada!', null, null, 'delivered', 'Maria Oliveira', now() - interval '10 minutes'),
    -- Pedro Santos (Bruno Lima - business)
    ('Pedro Santos', 'demo-pedro-1', 'inbound',  'text',   'Empresa interessada em 10 unidades para revenda.', null, null, 'read', 'Pedro Santos', now() - interval '1 day' + interval '10:00'),
    ('Pedro Santos', 'demo-pedro-2', 'outbound', 'text',   'Ótimo, Pedro! Vou preparar uma proposta corporativa.', null, null, 'read', 'Bruno Lima', now() - interval '1 day' + interval '10:12'),
    ('Pedro Santos', 'demo-pedro-3', 'outbound', 'document','Tabela de preços atacado:', 'tabela-atacado.pdf', 'application/pdf', 'read', 'Bruno Lima', now() - interval '1 day' + interval '10:15'),
    ('Pedro Santos', 'demo-pedro-4', 'inbound',  'text',   'Recebi, analiso e retorno.', null, null, 'delivered', 'Pedro Santos', now() - interval '30 minutes'),
    -- Fernanda Costa (Bruno Lima - business, resolvida)
    ('Fernanda Costa', 'demo-fernanda-1', 'inbound', 'text','Suporte: meu acesso não carrega.', null, null, 'read', 'Fernanda Costa', now() - interval '5 days' + interval '09:00'),
    ('Fernanda Costa', 'demo-fernanda-2', 'outbound','text','Fernanda, liberei seu acesso novamente. Tente agora.', null, null, 'read', 'Bruno Lima', now() - interval '5 days' + interval '09:20'),
    ('Fernanda Costa', 'demo-fernanda-3', 'inbound', 'text','Agora funcionou, valeu!', null, null, 'read', 'Fernanda Costa', now() - interval '5 days' + interval '09:25'),
    -- Lucas Pereira (Carla Mendes)
    ('Lucas Pereira', 'demo-lucas-1', 'inbound',  'text',  'Qual o prazo de garantia?', null, null, 'read', 'Lucas Pereira', now() - interval '6 hours'),
    ('Lucas Pereira', 'demo-lucas-2', 'outbound', 'text',  'Garantia de 12 meses, Lucas.', null, null, 'read', 'Carla Mendes', now() - interval '5 hours'),
    ('Lucas Pereira', 'demo-lucas-3', 'inbound',  'image', null, 'foto-defeito.png', 'image/png', 'delivered', 'Lucas Pereira', now() - interval '20 minutes'),
    ('Lucas Pereira', 'demo-lucas-4', 'inbound',  'text',  'Apareceu esse defeito hoje.', null, null, 'delivered', 'Lucas Pereira', now() - interval '18 minutes'),
    -- Beatriz Almeida (Carla Mendes, encerrada)
    ('Beatriz Almeida', 'demo-beatriz-1', 'inbound', 'text','Quero cancelar o pedido 8821.', null, null, 'read', 'Beatriz Almeida', now() - interval '8 days'),
    ('Beatriz Almeida', 'demo-beatriz-2', 'outbound','text','Cancelamento concluído, Beatriz. Estorno em até 5 dias.', null, null, 'read', 'Carla Mendes', now() - interval '8 days' + interval '01:00')
  ) as v(cname, ext, dir, mtype, content, fname, mime, status, sender, sent_at)
  where v.cname = cn.name
) m
;

commit;
