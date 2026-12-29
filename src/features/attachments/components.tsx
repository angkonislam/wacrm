// [CUSTOM — Angkon's fork] Attachments (all channels), UI.
// AttachmentList renders message attachments (image thumb /
// file chip); AttachPicker uploads agent files to chat-media
// and stages them as chips above the composer. Mobile: chips
// wrap, thumbs cap at max-w-full so panels never overflow.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Loader2, Paperclip, X, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import {
  ALLOWED_MIME_TYPES,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  coerceAttachments,
  isAllowedMime,
  kindFromMime,
  type ChannelAttachment,
} from "./logic";

export type { ChannelAttachment };

// [CUSTOM EDIT] Quick Look (2026-12-29): Messenger-style in-CRM
// preview — image/video open in a lightbox (zoom, prev/next,
// download, open-original, Esc), video/audio play inline in
// the bubble. No new tab on click. Mobile: overlay fits the
// viewport (max-h/max-w with dvh), controls stay reachable.
function QuickLook({
  items,
  index,
  onClose,
  onIndex,
}: {
  items: ChannelAttachment[];
  index: number;
  onClose: () => void;
  onIndex: (i: number) => void;
}) {
  const [zoom, setZoom] = useState(false);
  const att = items[index];
  const step = useCallback(
    (d: number) => {
      setZoom(false);
      onIndex((index + d + items.length) % items.length);
    },
    [index, items.length, onIndex],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, step]);
  if (!att?.url) return null;
  const btn =
    "flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20";
  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-black/90"
      role="dialog"
      aria-modal="true"
      aria-label={att.name}
      onClick={onClose}
    >
      <div
        className="flex items-center gap-2 p-3"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="min-w-0 flex-1 truncate text-sm text-white">
          {att.name}
          {items.length > 1 ? ` · ${index + 1}/${items.length}` : ""}
        </span>
        {att.kind === "image" && (
          <button type="button" className={btn} aria-label="Zoom" onClick={() => setZoom((z) => !z)}>
            {zoom ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
          </button>
        )}
        <a className={btn} href={att.url} download={att.name} aria-label="Download">
          <Download className="h-5 w-5" />
        </a>
        <a className={btn} href={att.url} target="_blank" rel="noreferrer" aria-label="Open original">
          <ExternalLink className="h-5 w-5" />
        </a>
        <button type="button" className={btn} aria-label="Close" onClick={onClose}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
        {items.length > 1 && (
          <button type="button" className={`${btn} absolute left-2 z-10`} aria-label="Previous" onClick={(e) => { e.stopPropagation(); step(-1); }}>
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        {att.kind === "video" ? (
          <video
            key={att.url}
            src={att.url}
            controls
            autoPlay
            className="max-h-full max-w-full rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={att.url}
            src={att.url}
            alt={att.name}
            onClick={(e) => { e.stopPropagation(); setZoom((z) => !z); }}
            className={zoom ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain"}
          />
        )}
        {items.length > 1 && (
          <button type="button" className={`${btn} absolute right-2 z-10`} aria-label="Next" onClick={(e) => { e.stopPropagation(); step(1); }}>
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>
    </div>
  );
}

export function AttachmentList({ value }: { value: unknown }) {
  const attachments = coerceAttachments(value);
  const [look, setLook] = useState<number | null>(null);
  const [broken, setBroken] = useState<Set<number>>(new Set());
  if (!attachments.length) return null;
  const viewable = attachments.filter(
    (a) => a.url && (a.kind === "image" || a.kind === "video"),
  );
  const openLook = (att: ChannelAttachment) =>
    setLook(Math.max(0, viewable.indexOf(att)));
  const chip = (att: ChannelAttachment, i: number) =>
    att.url ? (
      <a
        key={i}
        href={att.url}
        target="_blank"
        rel="noreferrer"
        download={att.name}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-black/10 px-2.5 py-1 text-xs underline-offset-2 hover:underline dark:bg-white/10"
      >
        <FileText className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{att.name}</span>
        {att.size ? (
          <span className="shrink-0 opacity-70">
            {Math.max(1, Math.round(att.size / 1024))} KB
          </span>
        ) : null}
      </a>
    ) : (
      <span
        key={i}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-black/10 px-2.5 py-1 text-xs dark:bg-white/10"
        title="File is in the original mailbox"
      >
        <FileText className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{att.name}</span>
      </span>
    );
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {attachments.map((att, i) =>
        att.kind === "image" && att.url && !broken.has(i) ? (
          <button
            key={i}
            type="button"
            onClick={() => openLook(att)}
            className="block max-w-full cursor-zoom-in"
            aria-label={`Preview ${att.name}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={att.url}
              alt={att.name}
              className="max-h-56 w-auto max-w-full rounded-2xl object-cover"
              loading="lazy"
              onError={() => setBroken((b) => new Set(b).add(i))}
            />
          </button>
        ) : att.kind === "video" && att.url ? (
          <video
            key={i}
            src={att.url}
            controls
            preload="metadata"
            className="max-h-56 w-auto max-w-full rounded-2xl"
            onClick={() => openLook(att)}
          />
        ) : att.kind === "audio" && att.url ? (
          <audio key={i} src={att.url} controls preload="metadata" className="max-w-full" />
        ) : (
          chip(att, i)
        ),
      )}
      {look !== null && (
        <QuickLook
          items={viewable}
          index={look}
          onClose={() => setLook(null)}
          onIndex={setLook}
        />
      )}
    </div>
  );
}

export function AttachPicker({
  value,
  onChange,
  disabled,
}: {
  value: ChannelAttachment[];
  onChange: (next: ChannelAttachment[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    const chosen = Array.from(files).slice(
      0,
      MAX_ATTACHMENTS - value.length,
    );
    setUploading(true);
    try {
      const added: ChannelAttachment[] = [];
      for (const file of chosen) {
        if (!isAllowedMime(file.type)) {
          toast.error(`Unsupported file type: ${file.name}`);
          continue;
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toast.error(`File too large (max 10 MB): ${file.name}`);
          continue;
        }
        const { mediaUrl } = await uploadAccountMedia("chat-media", file);
        added.push({
          name: file.name,
          mime: file.type,
          size: file.size,
          url: mediaUrl,
          kind: kindFromMime(file.type),
        });
      }
      if (added.length) onChange([...value, ...added]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ALLOWED_MIME_TYPES.join(",")}
        className="hidden"
        onChange={(e) => void pick(e.target.files)}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        disabled={disabled || uploading || value.length >= MAX_ATTACHMENTS}
        onClick={() => inputRef.current?.click()}
        aria-label="Attach file"
        title="Attach image / file (max 10 MB)"
      >
        {uploading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Paperclip className="h-4 w-4" />
        )}
      </Button>
    </>
  );
}

export function StagedAttachments({
  value,
  onChange,
}: {
  value: ChannelAttachment[];
  onChange: (next: ChannelAttachment[]) => void;
}) {
  if (!value.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {value.map((att, i) => (
        <span
          key={i}
          className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs"
        >
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-40 truncate">{att.name}</span>
          <button
            type="button"
            aria-label={`Remove ${att.name}`}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
    </div>
  );
}
