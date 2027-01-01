import type { CapacitorConfig } from '@capacitor/cli';

// Fully local: no server.url, so the app only ever loads the bundled dist-app/.
const config: CapacitorConfig = {
  appId: 'io.github.mb-dev.robowords',
  appName: 'Robo Words',
  webDir: 'dist-app',
  backgroundColor: '#dff1ff',
  ios: { backgroundColor: '#dff1ff', contentInset: 'never', allowsLinkPreview: false },
};
export default config;
