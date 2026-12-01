import { avatarColor, cn, getInitials } from "@/lib/utils";

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  statusDot?: "online" | "offline" | null;
}

const SIZES = {
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-12 w-12 text-base",
  xl: "h-16 w-16 text-lg",
};

export function Avatar({ name, src, size = "md", className, statusDot }: AvatarProps) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={name}
          className={cn(
            "rounded-full object-cover ring-1 ring-black/5",
            SIZES[size],
          )}
        />
      ) : (
        <span
          className={cn(
            "flex items-center justify-center rounded-full font-semibold ring-1 ring-black/5",
            SIZES[size],
            avatarColor(name),
          )}
          aria-hidden
        >
          {getInitials(name)}
        </span>
      )}
      {statusDot && (
        <span
          className={cn(
            "absolute bottom-0 right-0 block h-2.5 w-2.5 rounded-full ring-2 ring-white",
            statusDot === "online" ? "bg-emerald-500" : "bg-slate-300",
          )}
        />
      )}
    </span>
  );
}
