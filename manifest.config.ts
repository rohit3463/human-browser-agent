import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

export default defineManifest({
  manifest_version: 3,
  name: 'Human Browser Agent',
  description:
    'Persona-driven, LLM-in-the-loop agent that performs tasks on complex websites the way a specific kind of human would.',
  version: pkg.version,
  action: {
    default_title: 'Human Browser Agent',
    default_icon: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
  },
  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
  side_panel: {
    default_path: 'src/sidepanel/index.html',
  },
  options_page: 'src/options/index.html',
  web_accessible_resources: [
    {
      resources: [
        'welcome.html',
        'demos/*.html',
        'demos/*.css',
        'icons/*.png',
      ],
      matches: ['<all_urls>'],
    },
  ],
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      all_frames: false,
    },
    {
      matches: ['<all_urls>'],
      js: ['src/content/page-network-tracker.ts'],
      run_at: 'document_start',
      all_frames: false,
      world: 'MAIN',
    },
  ],
  permissions: ['sidePanel', 'storage', 'scripting', 'activeTab', 'tabs'],
  host_permissions: ['<all_urls>'],
});
