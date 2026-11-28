import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
export const metadata: Metadata = {
  title: 'Visão geral · Bmax 2.0',
  description: 'Painel de controle para criar, conectar por QR Code e rodar o bot Bmax 2.0 no seu computador.',
  icons: { icon: '/icon.svg' },
};
export default function RootLayout({ children }: {children: ReactNode}) {
  return <html lang="pt-BR"><head><link rel="preload" href="/fonts/dm-sans.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/></head><body>{children}</body></html>;
}
