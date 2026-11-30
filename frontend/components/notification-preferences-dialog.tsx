"use client";

import { useState } from "react";
import { Loader2, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchApi } from "@/lib/api";
import {
  NOTIFICATIONS_API,
  notificationLabel,
  SEVERITIES,
  type NotificationPreferences,
  type Severity,
} from "@/lib/notifications";

const SEVERITY_OPTION: Record<Severity, string> = {
  info: "All notifications",
  success: "Success and above",
  warning: "Warning and above",
  critical: "Critical only",
};

export function NotificationPreferencesDialog() {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [saving, setSaving] = useState(false);

  const openDialog = async () => {
    setPrefs(null);
    setOpen(true);
    try {
      const res = await fetchApi(`${NOTIFICATIONS_API}/preferences`);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      setPrefs(body.data);
    } catch (e) {
      setOpen(false);
      toast.error((e instanceof Error && e.message) || "Failed to load preferences");
    }
  };

  const save = async () => {
    if (!prefs) return;
    setSaving(true);
    try {
      const res = await fetchApi(`${NOTIFICATIONS_API}/preferences`, {
        method: "PUT",
        body: JSON.stringify({
          emailEnabled: prefs.emailEnabled,
          emailMinSeverity: prefs.emailMinSeverity,
          mutedTypes: prefs.mutedTypes,
        }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      toast.success("Notification preferences saved");
      setOpen(false);
    } catch (e) {
      toast.error((e instanceof Error && e.message) || "Failed to save preferences");
    } finally {
      setSaving(false);
    }
  };

  const toggleType = (type: string, enabled: boolean) =>
    setPrefs((p) =>
      p && {
        ...p,
        mutedTypes: enabled
          ? p.mutedTypes.filter((t) => t !== type)
          : [...p.mutedTypes, type],
      }
    );

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void openDialog()}>
        <Settings2 className="h-3.5 w-3.5" /> Preferences
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Notification preferences</DialogTitle>
            <DialogDescription>
              Important alerts, such as flagged cases and review decisions, are always shown.
            </DialogDescription>
          </DialogHeader>

          {!prefs ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-semibold">Email</legend>
                <Label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={prefs.emailEnabled}
                    onChange={(e) => setPrefs({ ...prefs, emailEnabled: e.target.checked })}
                  />
                  Also send alerts to my email
                </Label>
                {!prefs.emailConfigured && (
                  <p className="text-xs text-muted-foreground">
                    Email is not set up on this server yet, so nothing will be sent.
                  </p>
                )}
                <Label className="flex flex-col items-start gap-1.5">
                  Send by email
                  <select
                    className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm disabled:opacity-50"
                    value={prefs.emailMinSeverity}
                    disabled={!prefs.emailEnabled}
                    onChange={(e) =>
                      setPrefs({ ...prefs, emailMinSeverity: e.target.value as Severity })
                    }
                  >
                    {SEVERITIES.map((s) => (
                      <option key={s} value={s}>
                        {SEVERITY_OPTION[s]}
                      </option>
                    ))}
                  </select>
                </Label>
              </fieldset>

              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-semibold">Optional notifications</legend>
                {prefs.mutableTypes.map((type) => (
                  <Label key={type} className="flex items-center gap-2 font-normal">
                    <input
                      type="checkbox"
                      checked={!prefs.mutedTypes.includes(type)}
                      onChange={(e) => toggleType(type, e.target.checked)}
                    />
                    {notificationLabel(type)}
                  </Label>
                ))}
              </fieldset>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={!prefs || saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
