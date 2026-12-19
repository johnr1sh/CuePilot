import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'CuePilot — Musical Director Console',
  description: 'A local-first music library, playback deck, cue pads, and fade controls for musical directors.',
  applicationName: 'CuePilot',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'CuePilot' },
};

export const viewport: Viewport = {
  themeColor: '#111619',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
