import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';

/**
 * Native-shell niceties. On the web this is a no-op; inside the Capacitor
 * Android app the hardware back button follows in-app history, returns to the
 * home route when opened from a deep link, and exits from home — the behaviour
 * Android users expect.
 */
export function initNativeShell(): void {
  if (!Capacitor.isNativePlatform()) return;

  void App.addListener('backButton', ({ canGoBack }) => {
    const hash = window.location.hash;
    const atHome = !hash || hash === '#/' || hash === '#';
    if (atHome) {
      void App.exitApp();
    } else if (canGoBack || window.history.length > 1) {
      window.history.back();
    } else {
      window.location.hash = '#/';
    }
  });
}
