import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import './globals.css';

const themeInitScript = `
try {
  var isLight = localStorage.getItem('macka-theme') === 'light';
  document.documentElement.classList.toggle('light', isLight);
  document.documentElement.style.background = isLight ? '#fff' : '#000';
} catch (_) {}
`;

export const metadata: Metadata = {
  title: 'Macka Funk Radio',
  description: 'Library, Jazz, Funk, Soul, Psychedelic, Rock, Disco, Boogie, Hip Hop, Dub, Cumbia music',
  icons: {
    icon: '/favicon.png',
    shortcut: '/favicon.png',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'Macka Funk Radio',
    description: 'Library, Jazz, Funk, Soul, Psychedelic, Rock, Disco, Boogie, Hip Hop, Dub, Cumbia music',
    url: 'https://macka.agtc.app',
    siteName: 'Macka Funk Radio',
    images: [{ url: 'https://macka.agtc.app/og.jpg', width: 1200, height: 630 }],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Macka Funk Radio',
    description: 'Library, Jazz, Funk, Soul, Psychedelic, Rock, Disco, Boogie, Hip Hop, Dub, Cumbia music',
    images: ['https://macka.agtc.app/og.jpg'],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uk" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body suppressHydrationWarning>
        {children}
        <Script
          defer
          src="https://a.agtc.app/script.js"
          data-website-id="2ed6bf8e-1312-4fb5-ad9d-b74cc5c97744"
          data-domains="macka.agtc.app"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
