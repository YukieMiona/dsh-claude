// Ported from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
/** The push service worker, served raw at CLAUDE_PUSH_WORKER_PATH. A string,
 *  not a module: a browser loads a worker by URL, outside the client bundle,
 *  so nothing here is type-checked and it stays this small.
 *
 *  push: one notice per session (`tag`), replacing the older one.
 *  notificationclick: focus an open DSH window and ask it to open the
 *  session, else open a new window at /?dshc-open=<id>. */
import { OPEN_SESSION_PARAM } from './contract.ts'

export const PUSH_WORKER_SOURCE = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  const session = typeof d.session === "string" && d.session ? d.session : null;
  event.waitUntil(self.registration.showNotification(d.title || "Claude Code", {
    body: d.body || "",
    // The page notice uses the same tag, so one replaces the other.
    tag: session ? "dshc:" + session : "dshc",
    renotify: true,
    data: { session: session },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const session = event.notification.data && event.notification.data.session;
  const url = new URL(session ? "/?${OPEN_SESSION_PARAM}=" + encodeURIComponent(session) : "/", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (open) {
      await open.focus();
      if (session) open.postMessage({ dshcOpen: session });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
`
