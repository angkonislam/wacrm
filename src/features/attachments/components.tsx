// [CUSTOM — Angkon's fork] Attachments (all channels), UI.
// AttachmentList renders message attachments (image thumb /
// file chip); AttachPicker uploads agent files to chat-media
// and stages them as chips above the composer. Mobile: chips
// wrap, thumbs cap at max-w-full so panels never overflow.

"use client";

import { useRef, useState } from "react";
import { FileText, Loader2, Paperclip, X } from "lucide-react";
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

export function AttachmentList({ value }: { value: unknown }) {
  const attachments = coerceAttachments(value);
  if (!attachments.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {attachments.map((att, i) =>
        att.kind === "image" && att.url ? (
          <a
            key={i}
            href={att.url}
            target="_blank"
            rel="noreferrer"
            className="block max-w-full"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={att.url}
              alt={att.name}
              className="max-h-56 w-auto max-w-full rounded-2xl object-cover"
              loading="lazy"
            />
          </a>
        ) : att.url ? (
          <a
            key={i}
            href={att.url}
            target="_blank"
            rel="noreferrer"
            download={att.name}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-black/10 px-2 py-1 text-xs underline-offset-2 hover:underline dark:bg-white/10"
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
            className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-black/10 px-2 py-1 text-xs dark:bg-white/10"
            title="File is in the original mailbox"
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{att.name}</span>
          </span>
        ),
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
