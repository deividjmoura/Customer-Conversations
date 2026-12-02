import type { ComponentProps } from "react";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  Bell,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Clock,
  Copy,
  Download,
  FileText,
  Filter,
  Inbox,
  Info,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  TriangleAlert,
  User,
  Users,
  Video,
  Wifi,
  WifiOff,
  X,
  Image as ImageGlyph,
  Mic,
  Unplug,
  CornerDownLeft,
  SlidersHorizontal,
  Bookmark,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Única fonte de ícones da aplicação (Lucide).
 *
 * Todos os ícones usam o mesmo traço (1,75), o mesmo grid de 24px e o mesmo
 * tratamento de pontas — evita mistura de bibliotecas e mantém consistência
 * óptica entre lista, conversa e diálogos.
 */
const STROKE = 1.75;

function createIcon(Icon: LucideIcon, displayName: string) {
  const Component = ({ strokeWidth = STROKE, ...props }: ComponentProps<LucideIcon>) => (
    <Icon strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...props} />
  );
  Component.displayName = displayName;
  return Component;
}

/* Navegação e ações */
export const SearchIcon = createIcon(Search, "SearchIcon");
export const FilterIcon = createIcon(Filter, "FilterIcon");
export const SlidersIcon = createIcon(SlidersHorizontal, "SlidersIcon");
export const ChevronLeftIcon = createIcon(ChevronLeft, "ChevronLeftIcon");
export const ChevronRightIcon = createIcon(ChevronRight, "ChevronRightIcon");
export const ChevronDownIcon = createIcon(ChevronDown, "ChevronDownIcon");
export const ArrowDownIcon = createIcon(ArrowDown, "ArrowDownIcon");
export const ArrowLeftIcon = createIcon(ArrowLeft, "ArrowLeftIcon");
export const ArrowRightIcon = createIcon(ArrowRight, "ArrowRightIcon");
export const ArrowUpRightIcon = createIcon(ArrowUpRight, "ArrowUpRightIcon");
export const MoreIcon = createIcon(MoreHorizontal, "MoreIcon");
export const MenuIcon = createIcon(Menu, "MenuIcon");
export const XIcon = createIcon(X, "XIcon");
export const PlusIcon = createIcon(Plus, "PlusIcon");
export const PencilIcon = createIcon(Pencil, "PencilIcon");
export const TrashIcon = createIcon(Trash2, "TrashIcon");
export const CopyIcon = createIcon(Copy, "CopyIcon");
export const CheckIcon = createIcon(Check, "CheckIcon");
export const CheckCheckIcon = createIcon(CheckCheck, "CheckCheckIcon");
export const LogoutIcon = createIcon(LogOut, "LogoutIcon");
export const SettingsIcon = createIcon(Settings2, "SettingsIcon");
export const CornerDownLeftIcon = createIcon(CornerDownLeft, "CornerDownLeftIcon");
export const BookmarkIcon = createIcon(Bookmark, "BookmarkIcon");

/* Comunicação */
export const MessageSquareIcon = createIcon(MessageSquare, "MessageSquareIcon");
export const InboxIcon = createIcon(Inbox, "InboxIcon");
export const SendIcon = createIcon(Send, "SendIcon");
export const PhoneIcon = createIcon(Phone, "PhoneIcon");
export const SmartphoneIcon = createIcon(Smartphone, "SmartphoneIcon");
export const AtIcon = createIcon(AtSign, "AtIcon");
export const UsersIcon = createIcon(Users, "UsersIcon");
export const UserIcon = createIcon(User, "UserIcon");

/* Mídia */
export const ImageIcon = createIcon(ImageGlyph, "ImageIcon");
export const VideoIcon = createIcon(Video, "VideoIcon");
export const AudioIcon = createIcon(Mic, "AudioIcon");
export const FileIcon = createIcon(FileText, "FileIcon");
export const DownloadIcon = createIcon(Download, "DownloadIcon");

/* Estados */
export const AlertIcon = createIcon(TriangleAlert, "AlertIcon");
export const InfoIcon = createIcon(Info, "InfoIcon");
export const LoaderIcon = createIcon(Loader2, "LoaderIcon");
export const CircleCheckIcon = createIcon(CircleCheck, "CircleCheckIcon");
export const CircleAlertIcon = createIcon(CircleAlert, "CircleAlertIcon");
export const CircleDotIcon = createIcon(CircleDot, "CircleDotIcon");
export const CircleSlashIcon = createIcon(CircleSlash, "CircleSlashIcon");
export const WifiIcon = createIcon(Wifi, "WifiIcon");
export const WifiOffIcon = createIcon(WifiOff, "WifiOffIcon");
export const RefreshIcon = createIcon(RefreshCw, "RefreshIcon");
export const ClockIcon = createIcon(Clock, "ClockIcon");
export const CalendarIcon = createIcon(CalendarDays, "CalendarIcon");
export const UnplugIcon = createIcon(Unplug, "UnplugIcon");
export const PlugIcon = createIcon(Unplug, "PlugIcon");
export const LinkIcon = createIcon(Link2, "LinkIcon");
export const BellIcon = createIcon(Bell, "BellIcon");

/* Estrutura */
export const TagIcon = createIcon(Tag, "TagIcon");
export const PanelRightIcon = createIcon(PanelRight, "PanelRightIcon");
export const LayoutGridIcon = createIcon(LayoutGrid, "LayoutGridIcon");
export const ListIcon = createIcon(List, "ListIcon");
export const SparklesIcon = createIcon(Sparkles, "SparklesIcon");
export const ArchiveIcon = createIcon(Archive, "ArchiveIcon");
