import { avatarTone } from "@/lib/avatar";
import { cn, getInitials } from "@/lib/utils";

type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  className?: string;
  /** Ponto de presença: verde quando a conexão está ativa. */
  statusDot?: "online" | "offline" | null;
}

const SIZES: Record<AvatarSize, { box: string; text: string; dot: string }> = {
  xs: { box: "h-7 w-7", text: "text-[10px]", dot: "h-2 w-2" },
  sm: { box: "h-8 w-8", text: "text-[11px]", dot: "h-2 w-2" },
  md: { box: "h-10 w-10", text: "text-[13px]", dot: "h-2.5 w-2.5" },
  lg: { box: "h-12 w-12", text: "text-sm", dot: "h-3 w-3" },
  xl: { box: "h-16 w-16", text: "text-lg", dot: "h-3.5 w-3.5" },
};

export function Avatar({ name, src, size = "md", className, statusDot }: AvatarProps) {
  const tone = avatarTone(name);
  const scale = SIZES[size];

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={name}
          className={cn(
            "rounded-full object-cover ring-1 ring-ink/5",
            scale.box,
          )}
        />
      ) : (
        <span
          className={cn(
            "flex select-none items-center justify-center rounded-full font-semibold tracking-tight",
            "ring-1 ring-inset ring-black/[0.04]",
            scale.box,
            scale.text,
          )}
          style={{ backgroundColor: tone.background, color: tone.foreground }}
          aria-hidden
        >
          {getInitials(name)}
        </span>
      )}
      {statusDot && (
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-surface",
            scale.dot,
            statusDot === "online" ? "bg-success" : "bg-ink-faint",
          )}
          title={statusDot === "online" ? "Sessão ativa" : "Sessão inativa"}
        />
      )}
    </span>
  );
}
