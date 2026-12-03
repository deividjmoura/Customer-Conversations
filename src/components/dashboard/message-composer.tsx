"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import type { QuickReply } from "@/lib/types";
import {
  applyQuickReply,
  detectQuickReplyTrigger,
  filterQuickReplies,
  type QuickReplyTrigger,
} from "@/lib/quick-replies";
import { cn } from "@/lib/utils";
import {
  AudioIcon,
  FileIcon,
  PaperclipIcon,
  SendIcon,
  StopIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { Spinner } from "@/components/ui/feedback";
import { Kbd } from "@/components/ui/kbd";

interface MessageComposerProps {
  quickReplies: QuickReply[];
  disabledReason?: string;
  /**
   * Envio real pelo número da conversa (integrado à produção).
   * Quando ausente, o compositor permanece somente rascunho. Selecionar uma
   * resposta rápida NUNCA envia: apenas preenche o campo.
   */
  onSendMessage?: (text: string) => Promise<void>;
  onSendMedia?: (
    file: File,
    caption: string,
    ptt: boolean,
    requestId: string,
    onProgress: (progress: number) => void,
  ) => Promise<string | null>;
  centered?: boolean;
}

const MAX_TEXTAREA_HEIGHT = 132; // ~6 linhas de 22px
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

const ALLOWED_CLIENT_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/webm",
]);

const ACCEPT_ATTR = Array.from(ALLOWED_CLIENT_MIMES).join(",");

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Compositor de mensagens (raio xl 28px, altura mín. 56px, crescimento de 1 a 6 linhas,
 * anexos validados até 25 MB, gravação de áudio com prévia/descarte e popover de respostas rápidas ao digitar /).
 */
export function MessageComposer({
  quickReplies,
  disabledReason = "Envio não disponível nesta versão",
  onSendMessage,
  onSendMedia,
  centered = false,
}: MessageComposerProps) {
  const [text, setText] = useState("");
  const [trigger, setTrigger] = useState<QuickReplyTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaRequestId, setMediaRequestId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<BlobPart[]>([]);
  const recordingSizeRef = useRef(0);
  const recordingExceededRef = useRef(false);
  const recordingDiscardedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = Boolean(onSendMessage);
  const canSendMedia = Boolean(onSendMedia);
  const hasText = Boolean(text.trim());

  useEffect(() => {
    if (!selectedFile || typeof URL.createObjectURL !== "function") {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => {
      if (typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(url);
      }
    };
  }, [selectedFile]);

  useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const suggestions = useMemo(
    () => (trigger ? filterQuickReplies(quickReplies, trigger.query) : []),
    [quickReplies, trigger],
  );

  const popoverOpen = Boolean(trigger);
  const hasSuggestions = suggestions.length > 0;

  // Auto-ajuste de 1 a 6 linhas sem alça de redimensionar manual.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [text]);

  const updateTrigger = useCallback((value: string, caret: number) => {
    setTrigger(detectQuickReplyTrigger(value, caret));
    setActiveIndex(0);
  }, []);

  const insertSuggestion = useCallback(
    (reply: QuickReply) => {
      if (!trigger) return;
      const result = applyQuickReply(text, trigger, reply.content);
      setText(result.text);
      setTrigger(null);
      window.requestAnimationFrame(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.focus({ preventScroll: true });
        element.setSelectionRange(result.caret, result.caret);
      });
    },
    [text, trigger],
  );

  const handleSend = async () => {
    const value = text.trim();
    if (!onSendMessage || !value || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSendMessage(value);
      setText("");
      setTrigger(null);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : "Não foi possível confirmar o envio.",
      );
    } finally {
      setSending(false);
    }
  };

  const handleSendMedia = async () => {
    if (!selectedFile || !onSendMedia || sending) return;
    setSending(true);
    setSendError(null);
    setUploadProgress(0);
    const stableId = mediaRequestId ?? crypto.randomUUID();
    if (!mediaRequestId) setMediaRequestId(stableId);
    try {
      const warning = await onSendMedia(
        selectedFile,
        text.trim(),
        selectedFile.type.startsWith("audio/") && selectedFile.name.startsWith("gravacao-"),
        stableId,
        setUploadProgress,
      );
      if (warning) {
        setSendError(warning);
      } else {
        setSelectedFile(null);
        setMediaRequestId(null);
        setText("");
        setTrigger(null);
        setUploadProgress(0);
      }
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Não foi possível enviar o arquivo.");
    } finally {
      setSending(false);
    }
  };

  const startAudioRecording = async () => {
    setRecordingError(null);
    setSendError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setRecordingError("A gravação de áudio não é suportada neste navegador.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      if (!mimeType) {
        stream.getTracks().forEach((track) => track.stop());
        setRecordingError("Este navegador não oferece um formato de gravação compatível.");
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType });
      recordingStreamRef.current = stream;
      recorderRef.current = recorder;
      recordingChunksRef.current = [];
      recordingSizeRef.current = 0;
      recordingExceededRef.current = false;
      recordingDiscardedRef.current = false;

      recorder.ondataavailable = (event) => {
        if (event.data.size <= 0) return;
        recordingSizeRef.current += event.data.size;
        if (recordingSizeRef.current > MAX_MEDIA_BYTES) {
          recordingExceededRef.current = true;
          setRecordingError("A gravação excedeu o limite de 25 MB.");
          if (recorder.state !== "inactive") recorder.stop();
          return;
        }
        recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        if (!recordingDiscardedRef.current) {
          const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType });
          const extension = recorder.mimeType.includes("ogg")
            ? "ogg"
            : recorder.mimeType.includes("mp4")
              ? "m4a"
              : "webm";
          if (recordingExceededRef.current || blob.size > MAX_MEDIA_BYTES) {
            setRecordingError("A gravação excedeu o limite de 25 MB.");
          } else if (blob.size > 0) {
            setSelectedFile(
              new File([blob], `gravacao-${Date.now()}.${extension}`, {
                type: recorder.mimeType,
              }),
            );
            setMediaRequestId(crypto.randomUUID());
          }
        }
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
      };
      recorder.start(250);
      setRecording(true);
    } catch {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      setRecordingError(
        "Não foi possível acessar o microfone. Verifique a permissão do navegador.",
      );
    }
  };

  const stopAudioRecording = () => {
    recordingDiscardedRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const discardAudioRecording = () => {
    recordingDiscardedRef.current = true;
    recordingChunksRef.current = [];
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
    }
  };

  const openSuggestions = () => {
    const separator = text.length > 0 && !/\s$/.test(text) ? " " : "";
    const next = `${text}${separator}/`;
    setText(next);
    setTrigger(detectQuickReplyTrigger(next, next.length));
    setActiveIndex(0);
    window.requestAnimationFrame(() => {
      const element = textareaRef.current;
      if (!element) return;
      element.focus({ preventScroll: true });
      element.setSelectionRange(next.length, next.length);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!popoverOpen) {
      if (event.key === "Escape") setTrigger(null);
      if (event.key === "Enter" && !event.shiftKey && (canSend || (canSendMedia && selectedFile))) {
        event.preventDefault();
        void (selectedFile ? handleSendMedia() : handleSend());
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setTrigger(null);
      return;
    }
    if (!hasSuggestions) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      insertSuggestion(suggestions[activeIndex]);
    }
  };

  return (
    <div className="shrink-0 bg-bg px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-6">
      <div className={cn("relative w-full", centered && "mx-auto max-w-[880px]")}>
        {popoverOpen && (
          <div
            role="listbox"
            aria-label="Sugestões de respostas rápidas"
            className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-[560px] overflow-hidden rounded-lg border border-line bg-surface shadow-e2 animate-popover-in"
          >
            {hasSuggestions ? (
              <div className="max-h-[212px] overflow-y-auto p-1.5">
                {suggestions.map((reply, index) => {
                  const active = index === activeIndex;
                  return (
                    <button
                      key={reply.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        insertSuggestion(reply);
                      }}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={cn(
                        "flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-left transition-colors duration-150",
                        active ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2",
                      )}
                    >
                      <Kbd className="shrink-0">/{reply.shortcut}</Kbd>
                      <span className="min-w-0 flex-1 truncate text-body">{reply.content}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-5 text-center">
                <p className="text-body font-medium text-ink-3">Nenhuma resposta encontrada.</p>
              </div>
            )}
          </div>
        )}

        {recording && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-tint px-3.5 py-2"
          >
            <span className="inline-flex items-center gap-2 text-body font-medium text-danger">
              <span className="h-2.5 w-2.5 rounded-full bg-danger animate-pulse" aria-hidden="true" />
              <span>Gravando áudio · {formatTimer(recordingSeconds)}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={discardAudioRecording}
                aria-label="Descartar gravação"
                className="inline-flex items-center gap-1 rounded-control px-2.5 py-1 text-aux font-medium text-ink-2 transition-colors hover:bg-surface hover:text-danger"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                <span>Descartar</span>
              </button>
              <button
                type="button"
                onClick={stopAudioRecording}
                aria-label="Concluir gravação para ouvir prévia"
                className="inline-flex items-center gap-1 rounded-control bg-danger px-2.5 py-1 text-aux font-semibold text-white transition-opacity hover:opacity-90"
              >
                <StopIcon className="h-3.5 w-3.5" />
                <span>Concluir</span>
              </button>
            </div>
          </div>
        )}

        {selectedFile && (
          <div className="mb-2 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 p-3">
            {previewUrl && selectedFile.type.startsWith("image/") ? (
              <Image
                src={previewUrl}
                alt="Prévia do anexo"
                width={56}
                height={56}
                unoptimized
                className="h-14 w-14 rounded-md object-cover"
              />
            ) : previewUrl && selectedFile.type.startsWith("audio/") ? (
              <audio
                controls
                preload="metadata"
                src={previewUrl}
                aria-label="Prévia da gravação de áudio"
                className="h-9 max-w-full"
              />
            ) : (
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-surface text-ink-2">
                <FileIcon className="h-5 w-5" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body font-medium text-ink">
                {selectedFile.name}
              </span>
              <span className="block text-caption tabular-nums text-ink-3">
                {(selectedFile.size / 1024 / 1024).toFixed(2).replace(".", ",")} MB
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                setMediaRequestId(null);
                setSendError(null);
              }}
              disabled={sending}
              aria-label="Remover anexo"
              className="inline-flex items-center gap-1 rounded-control px-2.5 py-1 text-aux font-medium text-ink-2 transition-colors hover:bg-surface hover:text-danger disabled:opacity-40"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Remover</span>
            </button>
          </div>
        )}

        {recordingError && (
          <p role="alert" className="mb-2 px-1 text-aux font-medium text-danger">
            {recordingError}
          </p>
        )}

        {selectedFile && sending && (
          <div
            className="mb-2 h-1.5 overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-label="Progresso do envio de arquivo"
            aria-valuenow={uploadProgress}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        )}

        <div
          className={cn(
            "flex min-h-[56px] items-end gap-2 rounded-xl border border-line-strong bg-surface px-3 py-2",
            "transition-[border-color,box-shadow] duration-150 ease-emphasized",
            "focus-within:border-primary focus-within:shadow-[0_0_0_5px_var(--focus-ring)]",
          )}
        >
          {canSendMedia && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT_ATTR}
                data-testid="composer-file-input"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  if (file) {
                    const mimeType = file.type.split(";")[0].trim().toLowerCase();
                    if (file.size > MAX_MEDIA_BYTES) {
                      setSelectedFile(null);
                      setMediaRequestId(null);
                      setRecordingError("O arquivo excede o limite de 25 MB.");
                    } else if (!ALLOWED_CLIENT_MIMES.has(mimeType)) {
                      setSelectedFile(null);
                      setMediaRequestId(null);
                      setRecordingError("Este formato de arquivo não é suportado.");
                    } else {
                      setSelectedFile(file);
                      setMediaRequestId(crypto.randomUUID());
                      setRecordingError(null);
                      setSendError(null);
                    }
                  }
                  event.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending || recording}
                aria-label="Anexar arquivo"
                title="Anexar imagem, documento ou áudio"
                className="mb-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40"
              >
                <PaperclipIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={recording ? stopAudioRecording : () => void startAudioRecording()}
                disabled={sending || Boolean(selectedFile)}
                aria-label={recording ? "Parar gravação" : "Gravar áudio"}
                title={recording ? "Parar gravação" : "Gravar mensagem de áudio"}
                className={cn(
                  "mb-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40",
                  recording
                    ? "bg-danger text-white"
                    : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                )}
              >
                {recording ? <StopIcon className="h-3.5 w-3.5" /> : <AudioIcon className="h-4 w-4" />}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={openSuggestions}
            title="Respostas rápidas (/)"
            aria-label="Inserir resposta rápida"
            className="mb-1 inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-xs border border-line bg-surface-2 px-2 font-mono text-aux font-semibold text-ink-2 transition-colors hover:border-line-strong hover:text-primary"
          >
            /
          </button>

          <textarea
            ref={textareaRef}
            value={text}
            rows={1}
            maxLength={selectedFile ? 1024 : 4096}
            placeholder={
              selectedFile
                ? "Adicione uma legenda opcional..."
                : canSend
                  ? "Escreva uma mensagem... use / para respostas rápidas"
                  : "Escreva um rascunho... use / para respostas rápidas"
            }
            aria-label={canSend ? "Mensagem" : "Rascunho de mensagem"}
            onChange={(event) => {
              const { value, selectionStart } = event.target;
              setText(value);
              updateTrigger(value, selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onBlur={() => setTrigger(null)}
            className="max-h-[132px] min-h-[24px] flex-1 resize-none bg-transparent py-1.5 text-bubble leading-[22px] text-ink outline-none placeholder:text-ink-3"
          />

          {canSend ? (
            <button
              type="button"
              onClick={() => void (selectedFile ? handleSendMedia() : handleSend())}
              disabled={sending || (!hasText && !selectedFile)}
              title={
                selectedFile
                  ? "Enviar anexo"
                  : hasText
                    ? "Enviar mensagem"
                    : "Digite uma mensagem para enviar"
              }
              aria-label={selectedFile ? "Enviar anexo" : "Enviar mensagem"}
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-emphasized",
                (hasText || selectedFile) && !sending
                  ? "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-press"
                  : "cursor-not-allowed bg-surface-2 text-ink-3",
              )}
            >
              {sending ? <Spinner className="h-4 w-4" /> : <SendIcon className="h-4 w-4" />}
            </button>
          ) : (
            <button
              type="button"
              disabled
              title={disabledReason}
              aria-label={disabledReason}
              className="flex h-10 w-10 shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-surface-2 text-ink-3"
            >
              <SendIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        {sendError && (
          <p role="alert" className="mt-1.5 px-2 text-aux font-medium text-danger">
            {sendError}
          </p>
        )}

        <p className="mt-2 hidden flex-wrap items-center gap-1.5 px-2 text-caption text-ink-3 md:flex">
          {canSend ? (
            <>
              <span className="inline-flex items-center gap-1">
                <Kbd>Enter</Kbd> envia
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>Shift+Enter</Kbd> quebra a linha
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>/</Kbd> respostas rápidas
              </span>
            </>
          ) : (
            <>
              <span>Rascunho local</span>
              <span aria-hidden="true">·</span>
              <span>{disabledReason}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>Shift+Enter</Kbd> quebra a linha
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>/</Kbd> respostas rápidas
              </span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
