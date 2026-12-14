import type { Metadata, Viewport } from 'next';
import './globals.css';
import { TopNav } from '@/components/TopNav';
import { PwaRegister } from '@/components/PwaRegister';

export const metadata: Metadata = {
  title: 'Clearway — Highway Obstacle & Stop Prevention',
  description:
    'Crowdsourced highway stopped-vehicle detection, driver warning, and roadside stop prevention operations platform.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Clearway',
  },
};

export const viewport: Viewport = {
  themeColor: '#111315',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F6F7F8] text-[#111315] antialiased">
        <PwaRegister />
        <TopNav />
        {children}
      </body>
    </html>
  );
}
