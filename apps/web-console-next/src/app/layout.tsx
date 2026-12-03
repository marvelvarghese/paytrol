import type { Metadata, Viewport } from "next";
import "../styles/globals.css";
import { Providers } from "./providers";
import { headers } from "next/headers";
import { apiEdgeWorkersDevUrl, rememberRequestHost, resolveAppConfig, type AppConfig } from "@/lib/app-config";
import { InstallPrompt } from "@/components/paytrol/InstallPrompt";
import { THEME_BOOT } from "@/lib/paytrol-theme";


const SPLASH_SCREENS: [number, number, number][] = [
  [440, 956, 3], [402, 874, 3], [420, 912, 3], [430, 932, 3], [393, 852, 3], [428, 926, 3],
  [390, 844, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2], [375, 667, 2], [414, 736, 3],
];

async function requestConfig(): Promise<AppConfig> {
  const host = (await headers()).get("host");
  rememberRequestHost(host);
  return resolveAppConfig(process.env, undefined, host);
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Paytrol — AI Trip Fuel Cost Splitter",
    description: "Snap your car's instrument cluster, extract distance and fuel economy with Vision AI, and split fuel costs via SplitEco.",
    manifest: "/manifest.json",
    appleWebApp: {
      capable: true,
      title: "Paytrol",
      statusBarStyle: "black-translucent",
      startupImage: SPLASH_SCREENS.map(([width, height, ratio]) => ({
        url: `/splash/iphone-${width * ratio}x${height * ratio}.png`,
        media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`,
      })),
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#c9d6df",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const config = await requestConfig();
  const apiOrigin = apiEdgeWorkersDevUrl((config.deployEnv === "prod" ? "prod" : "stage"), config);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Loaded at runtime, not via next/font, so the build never depends on fetching Google Fonts. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" />
        <link rel="preconnect" href={apiOrigin} crossOrigin="anonymous" />
        <link rel="dns-prefetch" href={apiOrigin} />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-screen bg-[#dce5ec] text-slate-900 antialiased">
        <script
          dangerouslySetInnerHTML={{
            __html: "globalThis.__name=globalThis.__name||function(t){return t};",
          }}
        />
        <Providers config={config}>
          <InstallPrompt />
          {children}
        </Providers>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
                window.addEventListener('load', function () {
                  navigator.serviceWorker.register('/sw.js').catch(function () {});
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
