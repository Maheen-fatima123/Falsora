"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertTriangle,
  Info,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { NotificationPreferencesDialog } from "@/components/notification-preferences-dialog";
import { useNotifications } from "@/components/notifications-provider";
import { fetchApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  NOTIFICATIONS_API,
  notificationLabel,
  relativeTime,
  type AppNotification,
  type Severity,
} from "@/lib/notifications";

const PAGE_SIZE = 20;
const MAX_RELOAD = 100;

const SEVERITY_STYLE: Record<Severity, { icon: typeof Info; className: string }> = {
  critical: { icon: AlertTriangle, className: "bg-destructive/20 text-destructive" },
  warning: { icon: AlertCircle, className: "bg-orange-500/20 text-orange-500" },
  success: { icon: CheckCircle2, className: "bg-emerald-500/20 text-emerald-500" },
  info: { icon: Info, className: "bg-blue-500/20 text-blue-500" },
};

type SeverityFilter = Severity | "all";

const SEVERITY_FILTERS: { value: SeverityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "critical", label: "Critical" },
  { value: "warning", label: "Warning" },
  { value: "success", label: "Success" },
  { value: "info", label: "Info" },
];

function errorText(e: unknown, fallback: string): string {
  return (e instanceof Error && e.message) || fallback;
}

/** Calls the API and throws unless the server confirms success. */
async function call(path: string, init?: RequestInit) {
  const res = await fetchApi(`${NOTIFICATIONS_API}${path}`, init);
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(body.message || "Request failed");
  return body;
}

export default function AlertsPage() {
  const { unread, latestId, refresh } = useNotifications();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [severity, setSeverity] = useState<SeverityFilter>("all");

  const shownCount = useRef(0);
  // Only the newest request may update the list
  const requestId = useRef(0);

  const query = useCallback(
    (limit: number, cursor?: string) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (unreadOnly) params.set("unread", "true");
      if (severity !== "all") params.set("severity", severity);
      if (cursor) params.set("cursor", cursor);
      return `?${params}`;
    },
    [unreadOnly, severity]
  );

  const load = useCallback(async () => {
    const current = ++requestId.current;
    const limit = Math.min(MAX_RELOAD, Math.max(PAGE_SIZE, shownCount.current));
    try {
      const body = await call(query(limit));
      if (current !== requestId.current) return;
      setItems(body.data);
      setNextCursor(body.nextCursor);
      shownCount.current = body.data.length;
      setError("");
    } catch (e) {
      if (current === requestId.current) {
        setError(errorText(e, "Failed to load notifications"));
      }
    } finally {
      if (current === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [query]);

  // First load, filter changes, and whenever polling sees something new
  useEffect(() => {
    void load();
  }, [load, latestId, unread]);

  const changeFilter = (apply: () => void) => {
    shownCount.current = 0;
    setLoading(true);
    apply();
  };

  const loadMore = async () => {
    if (!nextCursor) return;
    const current = ++requestId.current;
    setLoadingMore(true);
    try {
      const body = await call(query(PAGE_SIZE, nextCursor));
      if (current !== requestId.current) return;
      setItems((prev) => [...prev, ...body.data]);
      setNextCursor(body.nextCursor);
      shownCount.current += body.data.length;
    } catch (e) {
      toast.error(errorText(e, "Failed to load more"));
    } finally {
      if (current === requestId.current) setLoadingMore(false);
    }
  };

  const act = async (path: string, method: "POST" | "DELETE", failure: string) => {
    try {
      await call(path, { method });
    } catch (e) {
      toast.error(errorText(e, failure));
    }
    // Always show what the server actually has
    await Promise.all([load(), refresh()]);
  };

  const openCase = (n: AppNotification) => {
    if (!n.isRead) void act(`/${n.id}/read`, "POST", "Failed to mark as read");
  };

  const filtered = unreadOnly || severity !== "all";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Alerts"
        description={unread === 0 ? "You're all caught up" : `${unread} unread`}
      >
        <NotificationPreferencesDialog />
        <Button
          variant="outline"
          size="sm"
          disabled={unread === 0}
          onClick={() => void act("/read-all", "POST", "Failed to mark all as read")}
        >
          Mark all read
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        {SEVERITY_FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={severity === f.value ? "default" : "outline"}
            aria-pressed={severity === f.value}
            onClick={() => {
              if (severity !== f.value) changeFilter(() => setSeverity(f.value));
            }}
          >
            {f.label}
          </Button>
        ))}
        <Button
          size="sm"
          variant={unreadOnly ? "default" : "outline"}
          aria-pressed={unreadOnly}
          onClick={() => changeFilter(() => setUnreadOnly((v) => !v))}
        >
          Unread only
        </Button>
      </div>

      <Card className="bg-background/60 backdrop-blur border-border/50">
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          )}
          {!loading && error && (
            <p className="text-sm text-destructive">{error}</p>
          )}
          {!loading && !error && items.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {filtered
                ? "No notifications match these filters."
                : "No notifications yet. Upload a case to see pipeline events."}
            </p>
          )}
          {!loading &&
            items.map((alert) => {
              const style = SEVERITY_STYLE[alert.severity] ?? SEVERITY_STYLE.info;
              const Icon = style.icon;
              return (
                <div
                  key={alert.id}
                  className="flex gap-4 items-start relative group"
                >
                  <div className="absolute left-[19px] top-10 bottom-[-24px] w-px bg-border group-last:hidden" />
                  <div
                    className={cn(
                      "mt-1 flex-shrink-0 h-10 w-10 rounded-full flex items-center justify-center border-2 border-background shadow-sm z-10",
                      style.className
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div
                    className={cn(
                      "flex-1 min-w-0 bg-card border border-border/50 rounded-lg p-4 shadow-sm group-hover:border-border transition-colors",
                      !alert.isRead && "border-primary/30"
                    )}
                  >
                    <div className="flex justify-between items-start gap-4">
                      <div className="min-w-0">
                        <h4 className="font-semibold leading-none mb-2 text-sm">
                          {notificationLabel(alert.type)}
                          {!alert.isRead && (
                            <span className="ml-2 text-[10px] text-primary">
                              NEW
                            </span>
                          )}
                        </h4>
                        <p className="text-sm text-muted-foreground break-words">
                          {alert.message}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          {alert.caseId && (
                            <Link
                              href={`/dashboard/cases/${alert.caseId}`}
                              onClick={() => openCase(alert)}
                              className="px-2 text-xs font-medium text-primary hover:underline"
                            >
                              Open case
                            </Link>
                          )}
                          {!alert.isRead && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 text-xs px-2"
                              onClick={() =>
                                void act(`/${alert.id}/read`, "POST", "Failed to mark as read")
                              }
                            >
                              Mark read
                            </Button>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-muted-foreground whitespace-nowrap">
                          {relativeTime(alert.createdAt)}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete notification"
                          title="Delete notification"
                          onClick={() =>
                            void act(`/${alert.id}`, "DELETE", "Failed to delete notification")
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          {!loading && nextCursor && (
            <Button
              variant="outline"
              size="sm"
              className="self-center"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Load older
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
