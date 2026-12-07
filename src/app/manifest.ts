import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CuePilot — Musical Director Console',
    short_name: 'CuePilot',
    description: 'A local-first music and cue console for musical directors.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f7f3',
    theme_color: '#f5f7f3',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
