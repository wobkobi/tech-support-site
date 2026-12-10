"use client";
// src/features/notifications/components/NotificationsView.tsx
// Per-device push setup: resolves the browser to one of five states and shows only the
// controls that work there. iOS needs a home-screen install, and a declined prompt there
// can only be undone in iOS Settings.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { Card, CardHeader } from "@/features/admin/components/ui/Card";
import { ConfirmDialog } from "@/features/admin/components/ui/ConfirmDialog";
import { useToast } from "@/features/admin/components/ui/Toast";
import type React from "react";
import { useCallback, useEffect, useState } from "react";

/** A registered device as returned by /api/admin/push/devices. */
interface PushDeviceRow {
  id: string;
  endpoint: string;
  label: string | null;
  createdAt: string;
  lastSeenAt: string | null;
}

/** Which controls the current browser can meaningfully show. */
type PushState = "loading" | "unsupported" | "needs-install" | "blocked" | "off" | "on";

/**
 * Converts a base64url VAPID key into the Uint8Array the Push API requires.
 * @param base64String - base64url-encoded application server key.
 * @returns The decoded key bytes.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  // Explicit ArrayBuffer: a bare `new Uint8Array(n)` widens to ArrayBufferLike, which
  // isn't a valid BufferSource for applicationServerKey.
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Names the current browser so the device list is readable at a glance.
 * @returns A short device label.
 */
function describeThisDevice(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return "Android";
  if (/Firefox/.test(ua)) return "Desktop Firefox";
  if (/Safari/.test(ua) && !/Chrome/.test(ua)) return "Desktop Safari";
  return "Desktop browser";
}

/**
 * Registers a browser subscription server-side (an upsert on its endpoint).
 * @param sub - The browser's push subscription.
 * @returns True when the server saved it.
 */
async function registerSubscription(sub: PushSubscription): Promise<boolean> {
  const json = sub.toJSON() as { keys?: { p256dh?: string; auth?: string } };
  const res = await fetch("/api/admin/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      endpoint: sub.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      label: describeThisDevice(),
      userAgent: navigator.userAgent,
    }),
  });
  return res.ok;
}

/**
 * Push notification setup and device management for the current browser.
 * @returns Notifications view element.
 */
export function NotificationsView(): React.ReactElement {
  const { toast } = useToast();
  const [state, setState] = useState<PushState>("loading");
  const [devices, setDevices] = useState<PushDeviceRow[]>([]);
  const [busy, setBusy] = useState(false);
  // The device awaiting a Remove confirmation; the dialog stays open (busy) while it runs.
  const [removing, setRemoving] = useState<PushDeviceRow | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const loadDevices = useCallback(async (): Promise<PushDeviceRow[] | null> => {
    try {
      const res = await fetch("/api/admin/push/devices");
      const d = (await res.json()) as { ok: boolean; devices?: PushDeviceRow[] };
      if (d.ok && d.devices) {
        setDevices(d.devices);
        return d.devices;
      }
    } catch {
      toast("Couldn't load registered devices.", { tone: "error" });
    }
    return null;
  }, [toast]);

  // Every branch is reachable on iOS; the wrong one shows an Enable button that does nothing.
  useEffect(() => {
    /**
     * Works out which of the five states this browser is in and stores it.
     * @returns Promise that resolves once the state has been set.
     */
    async function resolve(): Promise<void> {
      // Load the list in every state: an old device can be removed from any browser.
      const listed = loadDevices();
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        setState("unsupported");
        return;
      }

      // iOS only allows push for home-screen web apps, so show install steps.
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const isStandalone = window.matchMedia("(display-mode: standalone)").matches;
      if (isIOS && !isStandalone) {
        setState("needs-install");
        return;
      }

      if (Notification.permission === "denied") {
        setState("blocked");
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (!existing) {
        setState("off");
        return;
      }
      // A subscribed browser whose server row is gone (pruned after a 404, or removed from
      // the list) gets nothing, so register it again before calling it on.
      const list = await listed;
      if (list && !list.some((d) => d.endpoint === existing.endpoint)) {
        const registered = await registerSubscription(existing).catch(() => false);
        setState(registered ? "on" : "off");
        if (registered) await loadDevices();
        return;
      }
      setState("on");
    }

    void resolve();
  }, [loadDevices]);

  /** Subscribes this browser and registers it server-side. */
  async function enable(): Promise<void> {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""),
      });

      if (!(await registerSubscription(sub))) throw new Error("register failed");

      setState("on");
      await loadDevices();
      toast("Notifications enabled on this device.", { tone: "success" });
    } catch {
      // A declined prompt lands here too, and on iOS it cannot be re-asked.
      setState(Notification.permission === "denied" ? "blocked" : "off");
      toast("Couldn't enable notifications on this device.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  /** Unsubscribes this browser and removes it server-side. */
  async function disable(): Promise<void> {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      if (sub) {
        // Server first: a browser unsubscribed while its row stays would still be pushed to.
        const res = await fetch("/api/admin/push/unsubscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        if (!res.ok) throw new Error("unregister failed");
        await sub.unsubscribe();
      }
      setState("off");
      await loadDevices();
      toast("Notifications turned off on this device.", { tone: "success" });
    } catch {
      toast("Couldn't turn notifications off.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  /** Sends a test notification to every registered device. */
  async function sendTest(): Promise<void> {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/push/test", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        toast(d.error ?? "Couldn't send the test notification.", { tone: "error" });
        return;
      }
      toast(d.message ?? "Test sent - it should appear shortly.", { tone: "success" });
      await loadDevices();
    } catch {
      toast("Couldn't send the test notification.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Removes a device by endpoint.
   * @param endpoint - The device's push endpoint.
   */
  async function removeDevice(endpoint: string): Promise<void> {
    setRemoveBusy(true);
    try {
      const res = await fetch("/api/admin/push/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
      if (!res.ok) throw new Error("remove failed");
      // Removing this browser's own row turns it off here too, or the page would say on. Only
      // an "on" browser has a subscription; elsewhere `ready` may never resolve.
      if (state === "on") {
        const registration = await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.getSubscription();
        if (sub?.endpoint === endpoint) {
          await sub.unsubscribe().catch(() => false);
          setState("off");
        }
      }
      await loadDevices();
      toast("Device removed.", { tone: "success" });
    } catch {
      toast("Couldn't remove that device.", { tone: "error" });
    } finally {
      setRemoveBusy(false);
      setRemoving(null);
    }
  }

  if (state === "loading") {
    return <p className="text-sm text-admin-muted">Checking this device…</p>;
  }

  // What this browser can do; the registered devices list shows under it in every state.
  let thisDevice: React.ReactElement;
  if (state === "unsupported") {
    thisDevice = (
      <Card className="space-y-3">
        <CardHeader title="Not supported here" className="mb-3" />
        <p className="text-admin-muted">
          This browser can't receive push notifications. Booking and review emails still arrive as
          normal.
        </p>
      </Card>
    );
  } else if (state === "needs-install") {
    thisDevice = (
      <Card className="space-y-3">
        <CardHeader title="Add this to your Home Screen first" className="mb-3" />
        <p className="text-admin-muted">
          On iPhone, notifications only work once the admin is installed to the Home Screen. Safari
          tabs can't receive them.
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-admin-text">
          <li>Tap the Share button in Safari (on newer iPhones it's in the ••• menu)</li>
          <li>
            Choose &quot;Add to Home Screen&quot;. If you see &quot;Open as Web App&quot;, leave it
            on
          </li>
          <li>Open the admin from the new Home Screen icon</li>
          <li>Sign in again - the installed app has its own login</li>
          <li>Come back to this page and turn notifications on</li>
        </ol>
      </Card>
    );
  } else if (state === "blocked") {
    thisDevice = (
      <Card className="space-y-3">
        <CardHeader title="Notifications are blocked" className="mb-3" />
        <p className="text-admin-muted">
          This device declined the prompt, and it can't be asked again from the page. On iPhone,
          turn it back on in Settings &gt; Notifications &gt; TTP Admin (or whatever you named the
          Home Screen icon), then reload this page.
        </p>
      </Card>
    );
  } else {
    thisDevice = (
      <Card className="space-y-3">
        <CardHeader title="This device" className="mb-3" />
        {state === "on" ? (
          <>
            <p className="text-admin-muted">Notifications are on for this device.</p>
            <div className="flex flex-wrap gap-2">
              <AdminButton onClick={() => void sendTest()} busy={busy}>
                Send test notification
              </AdminButton>
              <AdminButton variant="secondary" onClick={() => void disable()} disabled={busy}>
                Turn off
              </AdminButton>
            </div>
          </>
        ) : (
          <>
            <p className="text-admin-muted">
              Get a notification when a booking arrives, changes, or a review comes in.
            </p>
            <AdminButton onClick={() => void enable()} busy={busy}>
              Enable on this device
            </AdminButton>
          </>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {thisDevice}

      {devices.length > 0 && (
        <Card className="space-y-3">
          <CardHeader title="Registered devices" className="mb-3" />
          <ul className="divide-y divide-admin-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-admin-text">{d.label ?? "Unnamed device"}</p>
                  <p className="text-sm text-admin-muted" suppressHydrationWarning>
                    {d.lastSeenAt
                      ? `Last notified ${new Date(d.lastSeenAt).toLocaleString("en-NZ")}`
                      : "Not notified yet"}
                  </p>
                </div>
                <AdminButton variant="danger" size="xs" onClick={() => setRemoving(d)}>
                  Remove
                </AdminButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={removing !== null}
        title="Remove this device?"
        body={`${removing?.label ?? "This device"} will stop getting notifications until it's turned on again there.`}
        confirmLabel="Remove device"
        tone="danger"
        busy={removeBusy}
        onConfirm={() => {
          if (removing) void removeDevice(removing.endpoint);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
