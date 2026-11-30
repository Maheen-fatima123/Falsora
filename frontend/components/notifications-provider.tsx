"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { fetchApi } from "@/lib/api";
import {
  NOTIFICATIONS_API,
  notificationLabel,
  type NotificationSummary,
} from "@/lib/notifications";

const POLL_MS = 10_000;

type NotificationsContextValue = {
  unread: number;
  latestId: string | null;
  refresh: () => Promise<void>;
};

const NotificationsContext = createContext<NotificationsContextValue>({
  unread: 0,
  latestId: null,
  refresh: async () => {},
});

export function useNotifications() {
  return useContext(NotificationsContext);
}

/**
 * Polls the notification summary for the whole dashboard: feeds the unread
 * badge, tells the Alerts page when to reload, and pops up new critical alerts.
 */
export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [summary, setSummary] = useState({ unread: 0, latestId: null as string | null });
  // null until the first load, so existing alerts don't pop up on page open
  const seenCritical = useRef<Set<string> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchApi(`${NOTIFICATIONS_API}/summary`);
      const body = await res.json();
      if (!res.ok || !body.success) return;
      const data = body.data as NotificationSummary;

      setSummary((prev) =>
        prev.unread === data.unread && prev.latestId === data.latestId
          ? prev
          : { unread: data.unread, latestId: data.latestId }
      );

      const seen = seenCritical.current;
      if (seen === null) {
        seenCritical.current = new Set(data.critical.map((n) => n.id));
        return;
      }
      for (const n of data.critical) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        toast.error(notificationLabel(n.type), {
          id: n.id,
          description: n.message,
          duration: 10_000,
          action: {
            label: "View",
            onClick: () =>
              router.push(n.caseId ? `/dashboard/cases/${n.caseId}` : "/dashboard/alerts"),
          },
        });
      }
    } catch {
      /* API offline — try again on the next poll */
    }
  }, [router]);

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    poll();
    const id = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);

  return (
    <NotificationsContext.Provider value={{ ...summary, refresh }}>
      {children}
    </NotificationsContext.Provider>
  );
}
