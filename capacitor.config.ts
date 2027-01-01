import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.benkhelifafarouk.germanvocabmaster',
  appName: 'German Vocab Master',
  webDir: 'dist',
  server: {
    // Serve the bundled app from https://localhost inside the WebView so
    // IndexedDB, service workers and the Web Speech API behave like a secure
    // web origin while staying fully offline.
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    // Keep the WebView clear of the status/navigation bars on Android 15+
    // where edge-to-edge is enforced.
    adjustMarginsForEdgeToEdge: 'force',
  },
};

export default config;
