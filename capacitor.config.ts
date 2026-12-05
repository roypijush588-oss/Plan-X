import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.madhyamikfocus.app',
  appName: 'Madhyamik Focus',
  webDir: 'dist',
  backgroundColor: '#08111f',
  android: {
    allowMixedContent: false,
    backgroundColor: '#08111f',
  },
};

export default config;
