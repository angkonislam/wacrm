// [CUSTOM — Angkon's fork] Deep link from Omni Inbox: channel
// pages auto-open ?c=<conversationId> once their list loads.
// Reads window.location (no useSearchParams Suspense needed) and
// fires at most once per id, so normal clicking is untouched.

"use client";

import { useEffect, useRef } from "react";

export function useDeepLinkConversation<T extends { id: string }>(
  conversations: T[],
  open: (conversation: T) => void | Promise<void>,
) {
  const doneFor = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || conversations.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("c");
    if (!id || doneFor.current === id) return;
    const match = conversations.find((c) => c.id === id);
    if (!match) return;
    doneFor.current = id;
    void open(match);
    // open identity changes per render; id+list drive this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations]);
}
