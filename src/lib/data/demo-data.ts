// =====================================================================
// Dados de DEMONSTRAÇÃO (apenas modo local "demo", sem Supabase).
//
// Estes dados são FICTÍCIOS e servem unicamente para validar a
// interface quando as variáveis do Supabase não estão configuradas.
// Eles NÃO representam mensagens reais e são claramente rotulados na
// interface ("Dados de demonstração"). Ao conectar um projeto
// Supabase real, estes dados deixam de ser usados.
// =====================================================================

import type { ConversationSummary, DashboardData, Message } from "@/lib/types";

const DEMO_ORG = "11111111-1111-1111-1111-111111111111";

function at(daysAgo: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function msg(
  m: Omit<Message, "organization_id" | "created_at" | "media_url" | "media_mime_type" | "media_filename" | "media_size_bytes" | "status" | "sender_name" | "content"> & {
    content?: string | null;
    media_mime_type?: string | null;
    media_filename?: string | null;
    media_size_bytes?: number | null;
    status?: Message["status"];
    sender_name?: string | null;
  },
): Message {
  return {
    organization_id: DEMO_ORG,
    media_url: null,
    media_mime_type: m.media_mime_type ?? null,
    media_filename: m.media_filename ?? null,
    media_size_bytes: m.media_size_bytes ?? null,
    status: m.status ?? null,
    sender_name: m.sender_name ?? null,
    content: m.content ?? null,
    created_at: m.sent_at,
    ...m,
  };
}

function conv(
  c: Omit<ConversationSummary, "organization_id">,
): ConversationSummary {
  return { organization_id: DEMO_ORG, ...c };
}

const SELLERS: DashboardData["sellers"] = [
  { id: "demo-seller-ana", name: "Ana Souza", avatar_url: null },
  { id: "demo-seller-bruno", name: "Bruno Lima", avatar_url: null },
  { id: "demo-seller-carla", name: "Carla Mendes", avatar_url: null },
];

const CONVERSATIONS: ConversationSummary[] = [
  conv({
    id: "demo-conv-joao",
    status: "open",
    unread_count: 2,
    last_message_at: at(0, 8, 20),
    created_at: at(3, 9, 0),
    customer_name: "João Silva",
    customer_phone: "+55 21 90000-1001",
    customer_avatar: null,
    seller_id: "demo-seller-ana",
    seller_name: "Ana Souza",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+55 11 90000-0001",
    connection_type: "personal",
    connection_status: "connected",
    message_count: 8,
    last_message_content: "Combinado, segue o link de pagamento no seu e-mail.",
    last_message_type: "text",
  }),
  conv({
    id: "demo-conv-maria",
    status: "pending",
    unread_count: 0,
    last_message_at: at(0, 11, 50),
    created_at: at(2, 11, 0),
    customer_name: "Maria Oliveira",
    customer_phone: "+55 21 90000-1002",
    customer_avatar: null,
    seller_id: "demo-seller-ana",
    seller_name: "Ana Souza",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+55 11 90000-0001",
    connection_type: "personal",
    connection_status: "connected",
    message_count: 4,
    last_message_content: "Esse vídeo esclareceu tudo, obrigada!",
    last_message_type: "text",
  }),
  conv({
    id: "demo-conv-pedro",
    status: "open",
    unread_count: 1,
    last_message_at: at(0, 11, 30),
    created_at: at(1, 10, 0),
    customer_name: "Pedro Santos",
    customer_phone: "+55 31 90000-1003",
    customer_avatar: null,
    seller_id: "demo-seller-bruno",
    seller_name: "Bruno Lima",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+55 11 90000-0002",
    connection_type: "business",
    connection_status: "connected",
    message_count: 4,
    last_message_content: "Recebi, analiso e retorno.",
    last_message_type: "text",
  }),
  conv({
    id: "demo-conv-fernanda",
    status: "resolved",
    unread_count: 0,
    last_message_at: at(5, 9, 25),
    created_at: at(5, 9, 0),
    customer_name: "Fernanda Costa",
    customer_phone: "+55 11 90000-1004",
    customer_avatar: null,
    seller_id: "demo-seller-bruno",
    seller_name: "Bruno Lima",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+55 11 90000-0002",
    connection_type: "business",
    connection_status: "connected",
    message_count: 3,
    last_message_content: "Agora funcionou, valeu!",
    last_message_type: "text",
  }),
  conv({
    id: "demo-conv-lucas",
    status: "open",
    unread_count: 3,
    last_message_at: at(0, 0, 18),
    created_at: at(1, 0, 0),
    customer_name: "Lucas Pereira",
    customer_phone: "+55 41 90000-1005",
    customer_avatar: null,
    seller_id: "demo-seller-carla",
    seller_name: "Carla Mendes",
    seller_avatar: null,
    whatsapp_connection_id: "22222222-2222-4222-8222-222222222222",
    connection_phone: "+55 11 90000-0003",
    connection_type: "personal",
    connection_status: "connected",
    message_count: 4,
    last_message_content: "Apareceu esse defeito hoje.",
    last_message_type: "text",
  }),
];

const MESSAGES: Record<string, Message[]> = {
  "demo-conv-joao": [
    msg({ id: "m1", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-1", direction: "inbound", message_type: "text", content: "Olá! Vi o anúncio do notebook e queria saber o preço.", status: "read", sender_name: "João Silva", sent_at: at(3, 9, 0) }),
    msg({ id: "m2", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-2", direction: "outbound", message_type: "text", content: "Bom dia, João! Claro, posso ajudar. O modelo básico sai por R$ 3.299.", status: "read", sender_name: "Ana Souza", sent_at: at(3, 9, 4) }),
    msg({ id: "m3", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-3", direction: "inbound", message_type: "text", content: "Tem em estoque?", status: "read", sender_name: "João Silva", sent_at: at(3, 9, 6) }),
    msg({ id: "m4", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-4", direction: "outbound", message_type: "image", content: "Foto do produto em estoque:", media_mime_type: "image/png", media_filename: "notebook-estoque.png", media_size_bytes: 248000, status: "read", sender_name: "Ana Souza", sent_at: at(3, 9, 10) }),
    msg({ id: "m5", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-5", direction: "inbound", message_type: "text", content: "Perfeito. Pode me enviar a nota fiscal?", status: "read", sender_name: "João Silva", sent_at: at(2, 14, 30) }),
    msg({ id: "m6", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-6", direction: "outbound", message_type: "document", content: "Segue o orçamento formal.", media_mime_type: "application/pdf", media_filename: "orcamento-joao.pdf", media_size_bytes: 92000, status: "read", sender_name: "Ana Souza", sent_at: at(2, 14, 35) }),
    msg({ id: "m7", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-7", direction: "inbound", message_type: "audio", media_mime_type: "audio/ogg", media_filename: "audio-joao.ogg", media_size_bytes: 132000, status: "read", sender_name: "João Silva", sent_at: at(1, 8, 15) }),
    msg({ id: "m8", conversation_id: "demo-conv-joao", external_message_id: "demo-joao-8", direction: "outbound", message_type: "text", content: "Combinado, segue o link de pagamento no seu e-mail.", status: "delivered", sender_name: "Ana Souza", sent_at: at(1, 8, 20) }),
  ],
  "demo-conv-maria": [
    msg({ id: "m1", conversation_id: "demo-conv-maria", external_message_id: "demo-maria-1", direction: "inbound", message_type: "text", content: "Oi, a entrega é para São Paulo?", status: "read", sender_name: "Maria Oliveira", sent_at: at(2, 11, 0) }),
    msg({ id: "m2", conversation_id: "demo-conv-maria", external_message_id: "demo-maria-2", direction: "outbound", message_type: "text", content: "Sim, Maria! Entregamos em todo o Brasil.", status: "read", sender_name: "Ana Souza", sent_at: at(2, 11, 3) }),
    msg({ id: "m3", conversation_id: "demo-conv-maria", external_message_id: "demo-maria-3", direction: "inbound", message_type: "video", media_mime_type: "video/mp4", media_filename: "video-produto.mp4", media_size_bytes: 1840000, status: "read", sender_name: "Maria Oliveira", sent_at: at(2, 11, 20) }),
    msg({ id: "m4", conversation_id: "demo-conv-maria", external_message_id: "demo-maria-4", direction: "inbound", message_type: "text", content: "Esse vídeo esclareceu tudo, obrigada!", status: "delivered", sender_name: "Maria Oliveira", sent_at: at(0, 11, 50) }),
  ],
  "demo-conv-pedro": [
    msg({ id: "m1", conversation_id: "demo-conv-pedro", external_message_id: "demo-pedro-1", direction: "inbound", message_type: "text", content: "Empresa interessada em 10 unidades para revenda.", status: "read", sender_name: "Pedro Santos", sent_at: at(1, 10, 0) }),
    msg({ id: "m2", conversation_id: "demo-conv-pedro", external_message_id: "demo-pedro-2", direction: "outbound", message_type: "text", content: "Ótimo, Pedro! Vou preparar uma proposta corporativa.", status: "read", sender_name: "Bruno Lima", sent_at: at(1, 10, 12) }),
    msg({ id: "m3", conversation_id: "demo-conv-pedro", external_message_id: "demo-pedro-3", direction: "outbound", message_type: "document", content: "Tabela de preços atacado:", media_mime_type: "application/pdf", media_filename: "tabela-atacado.pdf", media_size_bytes: 156000, status: "read", sender_name: "Bruno Lima", sent_at: at(1, 10, 15) }),
    msg({ id: "m4", conversation_id: "demo-conv-pedro", external_message_id: "demo-pedro-4", direction: "inbound", message_type: "text", content: "Recebi, analiso e retorno.", status: "delivered", sender_name: "Pedro Santos", sent_at: at(0, 11, 30) }),
  ],
  "demo-conv-fernanda": [
    msg({ id: "m1", conversation_id: "demo-conv-fernanda", external_message_id: "demo-fernanda-1", direction: "inbound", message_type: "text", content: "Suporte: meu acesso não carrega.", status: "read", sender_name: "Fernanda Costa", sent_at: at(5, 9, 0) }),
    msg({ id: "m2", conversation_id: "demo-conv-fernanda", external_message_id: "demo-fernanda-2", direction: "outbound", message_type: "text", content: "Fernanda, liberei seu acesso novamente. Tente agora.", status: "read", sender_name: "Bruno Lima", sent_at: at(5, 9, 20) }),
    msg({ id: "m3", conversation_id: "demo-conv-fernanda", external_message_id: "demo-fernanda-3", direction: "inbound", message_type: "text", content: "Agora funcionou, valeu!", status: "read", sender_name: "Fernanda Costa", sent_at: at(5, 9, 25) }),
  ],
  "demo-conv-lucas": [
    msg({ id: "m1", conversation_id: "demo-conv-lucas", external_message_id: "demo-lucas-1", direction: "inbound", message_type: "text", content: "Qual o prazo de garantia?", status: "read", sender_name: "Lucas Pereira", sent_at: at(0, 6, 0) }),
    msg({ id: "m2", conversation_id: "demo-conv-lucas", external_message_id: "demo-lucas-2", direction: "outbound", message_type: "text", content: "Garantia de 12 meses, Lucas.", status: "read", sender_name: "Carla Mendes", sent_at: at(0, 7, 0) }),
    msg({ id: "m3", conversation_id: "demo-conv-lucas", external_message_id: "demo-lucas-3", direction: "inbound", message_type: "image", media_mime_type: "image/png", media_filename: "foto-defeito.png", media_size_bytes: 312000, status: "delivered", sender_name: "Lucas Pereira", sent_at: at(0, 0, 20) }),
    msg({ id: "m4", conversation_id: "demo-conv-lucas", external_message_id: "demo-lucas-4", direction: "inbound", message_type: "text", content: "Apareceu esse defeito hoje.", status: "delivered", sender_name: "Lucas Pereira", sent_at: at(0, 0, 18) }),
  ],
};

const DEMO_TAGS: DashboardData["tags"] = [
  {
    id: "demo-tag-vip",
    organization_id: DEMO_ORG,
    name: "VIP",
    color: "violet",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "demo-tag-orcamento",
    organization_id: DEMO_ORG,
    name: "Orçamento",
    color: "amber",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const DEMO_QUICK_REPLIES: DashboardData["quickReplies"] = [
  {
    id: "demo-reply-saudacao",
    organization_id: DEMO_ORG,
    shortcut: "saudacao",
    content: "Olá! Tudo bem? Como posso ajudar hoje?",
    created_by: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "demo-reply-horario",
    organization_id: DEMO_ORG,
    shortcut: "horario",
    content: "Nosso atendimento funciona de segunda a sexta, das 8h às 18h.",
    created_by: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

export function getDemoDashboardData(): DashboardData {
  return {
    mode: "demo",
    conversations: [...CONVERSATIONS].sort(
      (a, b) =>
        (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
    ).map((conversation, index) => ({
      ...conversation,
      tag_ids: index === 0 ? ["demo-tag-vip"] : index === 1 ? ["demo-tag-orcamento"] : [],
    })),
    sellers: SELLERS,
    tags: DEMO_TAGS,
    quickReplies: DEMO_QUICK_REPLIES,
    connections: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        seller_id: "demo-seller-ana",
        seller_name: "Ana Souza",
        phone_number: "+5547996162721",
        account_type: "business",
        connection_status: "connected",
        auto_connect: true,
        disconnected_at: null,
        service_connected: true,
        service_registered: true,
        service_pairing_pending: false,
        service_last_close_code: null,
      },
    ],
    serviceAvailable: true,
    organizationId: DEMO_ORG,
    isAdmin: true,
    userEmail: "demo@exemplo.com",
  };
}

export function getDemoMessages(conversationId: string): Message[] {
  return (MESSAGES[conversationId] ?? []).sort((a, b) =>
    a.sent_at.localeCompare(b.sent_at),
  );
}
