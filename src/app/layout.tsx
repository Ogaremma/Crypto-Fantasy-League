import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';
import { OnboardingTour } from '@/components/onboarding-tour';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'Crypto Fantasy League',
  description: 'Build your fantasy crypto squad and compete based on real-world price performance.',
  keywords: ['crypto', 'fantasy', 'trading', 'competition', 'base', 'ethereum'],
  authors: [{ name: 'Crypto Fantasy League' }],
  creator: 'Crypto Fantasy League',
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'),
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: '/',
    siteName: 'Crypto Fantasy League',
    title: 'Crypto Fantasy League',
    description: 'Build your fantasy crypto squad and compete based on real-world price performance.',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Crypto Fantasy League',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Crypto Fantasy League',
    description: 'Build your fantasy crypto squad and compete based on real-world price performance.',
    images: ['/og-image.png'],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#080808' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

const themeScript = `(function(){try{var stored=localStorage.getItem('theme');var theme=stored==='light'||stored==='dark'||stored==='system'?stored:'dark';var resolved=theme==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):theme;var root=document.documentElement;root.classList.add(resolved);root.style.colorScheme=resolved;}catch(e){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark';}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="preconnect" href="https://assets.coingecko.com" />
        <link rel="dns-prefetch" href="https://api.coingecko.com" />
      </head>
      <body className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)] antialiased">
        <Providers>
          {children}
          <OnboardingTour />
        </Providers>
      </body>
    </html>
  );
}