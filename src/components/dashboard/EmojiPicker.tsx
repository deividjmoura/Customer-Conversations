"use client";
import { useRef, useState } from "react";
import { Smile } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
const EMOJI = ["😀", "😊", "😂", "❤️", "👍", "🙏", "🎉", "✅", "👋", "🤝", "💚", "📌", "📅", "💬", "✨", "😃"];
export function EmojiPicker({ onInsert, disabled }: { onInsert: (emoji: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <div ref={anchor} className="mb-1 shrink-0">
    <IconButton ref={trigger} label="Inserir emoji" disabled={disabled} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Smile className="h-5 w-5" /></IconButton>
    <Popover open={open} onClose={() => setOpen(false)} anchorRef={anchor} triggerRef={trigger} side="top" align="left" role="dialog" aria-label="Emojis" className="w-64 p-3">
      <p className="mb-2 text-body font-medium text-ink">Emojis</p>
      <div className="grid grid-cols-4 gap-1">{EMOJI.map((emoji, index) => <button type="button" key={index} aria-label={`Inserir ${emoji}`} onClick={() => { onInsert(emoji); setOpen(false); }} className="rounded-md p-2 text-2xl hover:bg-surface-2">{emoji}</button>)}</div>
    </Popover>
  </div>;
}
