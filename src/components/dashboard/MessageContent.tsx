import { Fragment } from "react";

/** Tiny, non-HTML formatter. Unmatched delimiters remain literal; user content never becomes markup. */
export function MessageContent({ text }: { text: string }) {
  const parts = text.split(/(```[^`]+```|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return <>{parts.map((part, index) => {
    if (part.startsWith("```") && part.endsWith("```")) return <code key={index} className="font-mono">{part.slice(3, -3)}</code>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index} className="font-mono">{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <strong key={index}>{part.slice(1, -1)}</strong>;
    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) return <em key={index}>{part.slice(1, -1)}</em>;
    if (part.startsWith("~") && part.endsWith("~") && part.length > 2) return <s key={index}>{part.slice(1, -1)}</s>;
    return <Fragment key={index}>{part}</Fragment>;
  })}</>;
}
