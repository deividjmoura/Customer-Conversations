/**
 * Tons determinísticos para avatares.
 *
 * A cor é derivada do nome/telefone, então a mesma pessoa mantém a mesma
 * identidade visual em qualquer tela e entre sessões.
 */

interface AvatarTone {
  background: string;
  foreground: string;
}

const TONES: AvatarTone[] = [
  { background: "#E8F2EE", foreground: "#1B5B49" },
  { background: "#F6EDE1", foreground: "#8A5417" },
  { background: "#EBEDF8", foreground: "#3D4794" },
  { background: "#F7E9EA", foreground: "#9B3B45" },
  { background: "#E7F0F5", foreground: "#24556E" },
  { background: "#F1ECF7", foreground: "#5B4188" },
  { background: "#EEF2E5", foreground: "#4B6220" },
  { background: "#F4EFF1", foreground: "#6B4453" },
];

export function avatarTone(seed: string | null | undefined): AvatarTone {
  const value = seed?.trim() || "?";
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return TONES[hash % TONES.length];
}

export const AVATAR_TONE_COUNT = TONES.length;
