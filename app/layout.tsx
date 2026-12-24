import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ふたりごはんプランナー",
  description: "ふたりで共有する、予算で選べる献立候補と買い物リスト",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    // ヘッダー（エメラルド）がステータスバー下まで伸びる全画面表示。
    // ノッチとの重なりはヘッダー側の safe-area パディングで避ける。
    statusBarStyle: "black-translucent",
    title: "ふたりごはん",
  },
  other: {
    // 旧iOS向け。新しいiOSはmanifestのdisplay: standaloneを見る
    "apple-mobile-web-app-capable": "yes",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/pwa-icon/192", sizes: "192x192", type: "image/png" },
      { url: "/pwa-icon/512", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#059669",
  width: "device-width",
  initialScale: 1,
  // ノッチ/ホームインジケータ領域まで描画し、safe-area-inset で余白を取る
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
