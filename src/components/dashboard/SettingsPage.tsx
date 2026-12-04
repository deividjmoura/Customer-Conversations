"use client";

import { useRef, useState } from "react";
import { OrganizationDeleteDialog } from "./organization-delete-dialog";
import { Bell, LockKeyhole, MessageSquare, Plug, UserRound } from "lucide-react";
import type { ConnectionOverview, ConversationTag } from "@/lib/types";
import { CONNECTION_STATUS_LABELS } from "@/lib/types";
import type { BrowserNotificationPermission, NotificationPreferences } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import type { PhoneScope } from "@/lib/phone-scope";
import type { ConversationFilters, DateWindow } from "@/lib/design";
import { prettyPhone } from "@/lib/design";

export type WallpaperChoice = "doodle" | "plain";
export interface SettingsPageProps {
  open: boolean; onClose: () => void;
  userEmail: string | null; isAdmin: boolean; mode: "supabase" | "demo";
  connections: ConnectionOverview[]; tags: ConversationTag[]; serviceAvailable: boolean;
  quickReplyCount: number;
  onOpenConnections: () => void; onOpenPairing: () => void; onOpenQuickReplies: () => void;
  preferences: NotificationPreferences; onPreferencesChange: (value: NotificationPreferences) => void;
  permission: BrowserNotificationPermission; onRequestPermission: () => Promise<BrowserNotificationPermission>;
  onTestNotification: () => void;
  wallpaper: WallpaperChoice; onWallpaperChange: (value: WallpaperChoice) => void;
  phoneScope: PhoneScope; onPhoneScopeChange: (value: PhoneScope) => void;
  filters: ConversationFilters; onFiltersChange: (value: ConversationFilters) => void; onClearFilters: () => void;
  onAccountDeleted: () => void;
}
const TABS = [
  { id: "account", title: "Conta e perfil", Icon: UserRound },
  { id: "connections", title: "Caixa de entrada e conexões", Icon: Plug },
  { id: "replies", title: "Respostas rápidas", Icon: MessageSquare },
  { id: "appearance", title: "Notificações e aparência", Icon: Bell },
  { id: "privacy", title: "Privacidade e segurança", Icon: LockKeyhole },
] as const;
type Tab = typeof TABS[number]["id"];

/** Settings façade delegates all server mutations to the existing audited modules. No second session engine. */
export function SettingsPage(props: SettingsPageProps) {
  const [tab, setTab] = useState<Tab>("account");
  const [deleteOrganizationOpen, setDeleteOrganizationOpen] = useState(false);
  const skipHistoryBackOnCloseRef = useRef(false);
  const launch = (action: () => void) => {
    skipHistoryBackOnCloseRef.current = true;
    props.onClose();
    action();
  };
  return <><Dialog open={props.open} onClose={props.onClose} skipHistoryBackOnCloseRef={skipHistoryBackOnCloseRef} title="Configurações" size="xl" className="wa-workspace" description="Preferências de atendimento e ferramentas da organização.">
    <div className="grid min-h-[380px] min-w-0 gap-5 md:grid-cols-[190px_minmax(0,1fr)]">
      <div role="tablist" aria-label="Seções de configurações" className="flex gap-1 overflow-x-auto md:flex-col">
        {TABS.map(({ id, title, Icon }, index) => <button key={id} id={`settings-tab-${id}`} role="tab" type="button" aria-selected={tab === id} aria-controls={`settings-panel-${tab}`} tabIndex={tab === id ? 0 : -1}
          onClick={() => setTab(id)} onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? TABS[0] : event.key === "End" ? TABS[4] : TABS[(index + (["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : 4)) % 5];
            setTab(next.id); document.getElementById(`settings-tab-${next.id}`)?.focus();
          }}
          className={cn("flex shrink-0 items-center gap-2 rounded-md px-3 py-3 text-left text-body transition-colors", tab === id ? "bg-primary-tint text-primary" : "text-ink-2 hover:bg-surface-2")}>
          <Icon className="h-4 w-4 shrink-0" />{title}
        </button>)}
      </div>
      <section id={`settings-panel-${tab}`} role="tabpanel" aria-labelledby={`settings-tab-${tab}`} tabIndex={0} className="min-w-0 space-y-5 py-2">
        {tab === "account" && <>
          <h3 className="text-lg font-medium text-ink">Conta e perfil</h3>
          <dl className="space-y-3 text-body"><div><dt className="text-ink-3">Conta autenticada</dt><dd className="mt-1 break-all text-ink">{props.userEmail ?? "Demonstração"}</dd></div><div><dt className="text-ink-3">Permissão</dt><dd className="mt-1 text-ink">{props.isAdmin ? "Administrador" : "Membro"}</dd></div></dl>
          <p className="text-body leading-6 text-ink-2">O nome comercial e o recado da conta são gerenciados no aplicativo WhatsApp. Esta integração não publica alterações de perfil.</p>
          {props.mode === "supabase" && props.isAdmin && <div className="mt-6 space-y-2 border-t border-danger/30 pt-4">
            <h4 className="text-sm font-semibold text-danger">Zona de exclusão</h4>
            <p className="text-sm leading-5 text-ink-2">Apaga a organização inteira, todos os números WhatsApp, conversas, arquivos e contas de todos os membros.</p>
            <Button variant="danger" size="sm" onClick={() => setDeleteOrganizationOpen(true)}>Excluir organização e todas as contas</Button>
          </div>}
        </>}
        {tab === "connections" && <>
          <h3 className="text-lg font-medium text-ink">Conexões WhatsApp</h3>
          <p className="text-body leading-6 text-ink-2">{props.connections.length} conexões cadastradas · {props.connections.filter((c) => c.connection_status === "connected").length} conectadas no banco.</p>
          <div className="rounded-lg border border-line bg-surface-2 p-3">
            <div className="mb-2 flex items-center justify-between gap-2"><span className="text-sm font-semibold text-ink">Números na caixa de entrada</span><span className="text-xs text-ink-3">{props.phoneScope.mode === "all" ? "Todos selecionados" : `${props.phoneScope.connectionIds.length} selecionado(s)`}</span></div>
            <label className="mb-2 flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-ink hover:bg-surface"><input type="radio" name="phone-scope" checked={props.phoneScope.mode === "all"} onChange={() => props.onPhoneScopeChange({mode:"all",connectionIds:[]})} className="h-4 w-4 accent-primary" />Todos os números</label>
            <div className="space-y-1">{props.connections.map((connection) => { const checked = props.phoneScope.mode !== "all" && props.phoneScope.connectionIds.includes(connection.id); return <label key={connection.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-ink hover:bg-surface"><input type="checkbox" data-connection-id={connection.id} checked={checked} onChange={(event) => { const next = event.target.checked ? [...(props.phoneScope.mode === "all" ? [] : props.phoneScope.connectionIds), connection.id] : props.phoneScope.connectionIds.filter((id) => id !== connection.id); if (next.length) props.onPhoneScopeChange({mode: next.length === 1 ? "single" : "multiple", connectionIds: next}); }} className="h-4 w-4 accent-primary" /><span className="min-w-0 flex-1 truncate">{connection.display_name || connection.seller_name || "WhatsApp"} · {prettyPhone(connection.phone_number)}</span><span className="shrink-0 text-[11px] text-ink-3">{CONNECTION_STATUS_LABELS[connection.connection_status]}</span>{checked && <span className="text-xs font-semibold text-primary">Selecionado</span>}</label>; })}</div>
          </div>
          <p className="text-xs text-ink-3">{props.serviceAvailable ? "Serviço Baileys disponível. Estado ao vivo na gestão de conexões." : "Estado ao vivo do serviço indisponível para esta sessão."}</p>
          
          {props.mode === "supabase" && props.isAdmin && <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => launch(props.onOpenConnections)}>Gerenciar sessões</Button><Button size="sm" onClick={() => launch(props.onOpenPairing)}>Conectar WhatsApp</Button></div>}
          <p className="text-xs leading-5 text-ink-3">Os números marcados determinam quais conversas e notificações aparecem nesta caixa. A seleção é individual desta sessão.</p>
          <div className="space-y-3 border-t border-line pt-4"><h4 className="text-sm font-semibold text-ink">Filtros da caixa de entrada</h4><label className="block space-y-1.5 text-sm text-ink-2"><span>Última atividade</span><select className="h-10 w-full rounded-md border border-line bg-surface px-3 text-ink" value={props.filters.date} onChange={(event) => props.onFiltersChange({...props.filters,date:event.target.value as DateWindow})}><option value="all">Qualquer data</option><option value="today">Hoje</option><option value="week">Últimos 7 dias</option><option value="month">Últimos 30 dias</option></select></label><label className="block space-y-1.5 text-sm text-ink-2"><span>Etiqueta</span><select className="h-10 w-full rounded-md border border-line bg-surface px-3 text-ink" value={props.filters.tagId ?? ""} onChange={(event) => props.onFiltersChange({...props.filters,tagId:event.target.value || null})}><option value="">Todas as etiquetas</option>{props.tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label><Button variant="ghost" size="sm" onClick={props.onClearFilters}>Limpar filtros</Button></div>
        </>}
        {tab === "replies" && <>
          <h3 className="text-lg font-medium text-ink">Respostas rápidas</h3>
          <p className="text-body leading-6 text-ink-2">{props.quickReplyCount} modelos cadastrados para a organização. Crie, edite e remova atalhos no gerenciador compartilhado.</p>
          <p className="text-body leading-6 text-ink-2">Use a barra / ou o ícone de raio no campo de mensagem. Selecionar um modelo apenas preenche o rascunho.</p>
          {props.mode === "supabase" && <Button variant="secondary" size="sm" onClick={() => launch(props.onOpenQuickReplies)}>Gerenciar respostas rápidas</Button>}
        </>}
        {tab === "appearance" && <>
          <h3 className="text-lg font-medium text-ink">Notificações e aparência</h3>
          <div className="flex items-center justify-between border-b border-line pb-3"><span className="text-body text-ink">Tema do aplicativo</span><ThemeToggle /></div>
          <fieldset className="space-y-2"><legend className="mb-2 text-body font-medium text-ink">Papel de parede</legend>{([{ id: "doodle", label: "Ilustrações" }, { id: "plain", label: "Fundo liso" }] as const).map(({ id, label }) => <label key={id} className="mr-4 inline-flex items-center gap-2 text-body text-ink-2"><input className="h-4 w-4 shrink-0 appearance-auto accent-primary" type="radio" name="wallpaper" value={id} checked={props.wallpaper === id} onChange={() => props.onWallpaperChange(id)} />{label}</label>)}</fieldset>
          <fieldset className="space-y-3"><legend className="mb-2 text-body font-medium text-ink">Alertas neste navegador</legend>{([{ id: "enabled", label: "Ativar notificações" }, { id: "sound", label: "Sons de mensagens" }, { id: "desktop", label: "Alertas na área de trabalho" }, { id: "showPreview", label: "Mostrar prévia da mensagem" }] as const).map(({ id, label }) => <label key={id} className="flex items-center justify-between gap-4 text-body text-ink-2">{label}<input className="h-4 w-4 shrink-0 appearance-auto accent-primary" type="checkbox" checked={props.preferences[id]} onChange={(event) => props.onPreferencesChange({ ...props.preferences, [id]: event.target.checked })} /></label>)}</fieldset>
          <p className="text-xs text-ink-3">Permissão do navegador: {props.permission === "granted" ? "permitida" : props.permission === "denied" ? "bloqueada" : props.permission === "unsupported" ? "não suportada" : "não solicitada"}.</p>
          <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => void props.onRequestPermission()} disabled={props.permission === "unsupported"}>Permitir alertas</Button><Button variant="secondary" size="sm" onClick={props.onTestNotification}>Testar notificação</Button></div>
        </>}
        {tab === "privacy" && <>
          <h3 className="text-lg font-medium text-ink">Privacidade e segurança</h3>
          <div className="rounded-md border border-line bg-surface-2 p-4 text-body leading-6 text-ink-2"><LockKeyhole className="mb-3 h-6 w-6 text-primary" />O transporte do WhatsApp usa criptografia de ponta a ponta. Esta plataforma é um dispositivo autorizado: mensagens são persistidas no backend e ficam acessíveis aos membros autorizados da organização. Isso não significa criptografia de ponta a ponta entre o navegador e o banco.</div>
          <p className="text-body leading-6 text-ink-2">O histórico e as ações são protegidos pelas políticas RLS e permissões do usuário.</p>
          <p className="text-xs leading-5 text-ink-3">Fixar, silenciar e papel de parede são preferências deste navegador por usuário e conexão. Arquivamento e etiquetas são persistidos pela organização.</p>
        </>}
      </section>
    </div>
  </Dialog><OrganizationDeleteDialog open={deleteOrganizationOpen} onClose={() => setDeleteOrganizationOpen(false)} onDeleted={props.onAccountDeleted} /></>;
}
