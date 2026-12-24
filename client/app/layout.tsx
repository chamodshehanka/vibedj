import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/saira-semi-condensed/latin-500.css';
import '@fontsource/saira-semi-condensed/latin-600.css';
import '@fontsource/saira-semi-condensed/latin-700.css';
import { asset } from '../lib/site';

export const metadata: Metadata = { title: 'VibeDJ', icons: { icon: { url: asset('favicon.svg'), type: 'image/svg+xml' } } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0b0b0d' };

export default function RootLayout({ children }: { children: ReactNode }) {
  // The chosen theme sets colours on <html> before React starts, which is expected.
  return <html lang="en" suppressHydrationWarning><body>{children}</body></html>;
}
