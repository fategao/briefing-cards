import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'tech.topicatlas.briefingcards',
  appName: '近期待办',
  webDir: 'dist',
  server: {
    url: 'https://fategao.github.io/briefing-cards/',
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: ['fategao.github.io', 'push.topicatlas.tech', 'gitee.com'],
  },
  android: {
    backgroundColor: '#f5f1e8',
  },
};

export default config;
