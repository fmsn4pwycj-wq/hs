/// <reference lib="webworker" />
// H♥S service worker: precaches the app shell only. It never caches API responses,
// decrypted messages or media. Push payloads contain no message content.
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL(new URL('index.html', self.registration.scope).href)));

self.addEventListener('message', (e) => { if (e.data?.type === 'SKIP_WAITING') self.skipWaiting(); });
// Apply updates immediately so both phones always run the latest version.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; tag?: string; type?: string } = {};
  try { data = event.data?.json() ?? {}; } catch { /* ignore */ }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = wins.some((w) => (w as WindowClient).visibilityState === 'visible');
    // If the app is open and visible, the in-app UI already handles it (except calls).
    if (visible && data.type === 'message') return;
    await self.registration.showNotification(data.title || 'Just You & Me', {
      body: data.body || 'New message',
      tag: data.tag || 'hs',
      icon: new URL('icons/icon-192.png', self.registration.scope).href,
      badge: new URL('icons/icon-192.png', self.registration.scope).href,
      renotify: true,
      requireInteraction: data.type === 'call',
      data: { url: new URL('chat', self.registration.scope).href },
    } as NotificationOptions);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if ('focus' in w) { await (w as WindowClient).focus(); (w as WindowClient).navigate?.(new URL('chat', self.registration.scope).href).catch(() => {}); return; } }
    await self.clients.openWindow(new URL('chat', self.registration.scope).href);
  })());
});
