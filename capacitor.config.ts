import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.routine.afterwork',
  appName: '下班後',
  webDir: 'dist',
  plugins: {
    LocalNotifications: { smallIcon: 'ic_stat_reminder', iconColor: '#23406E' },
    SystemBars: { insetsHandling: 'css', initialViewportFitValueHint: 'cover' },
  },
};

export default config;
