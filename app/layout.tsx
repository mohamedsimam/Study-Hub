import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/shared/ThemeProvider";
import { AppShell } from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "STUDY HUB — Personal Academic Management System",
  description:
    "Personal academic planner, daily tracker, timetable, six-term chapter syllabus, study timer, and examination analytics.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "STUDY HUB",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/icon-192.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0f1a",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=window.localStorage.getItem("study-hub-theme");var m=t==="light"?"light":"dark";var r=document.documentElement;r.setAttribute("data-theme",m);r.classList.remove("dark","light");r.classList.add(m);r.style.colorScheme=m;var meta=document.querySelector('meta[name="theme-color"]');if(meta){meta.setAttribute("content",m==="light"?"#f8fafc":"#0a0f1a");}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className="dark h-full antialiased"
    >
      <head>
        <meta name="color-scheme" content="dark light" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <ThemeProvider>
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
