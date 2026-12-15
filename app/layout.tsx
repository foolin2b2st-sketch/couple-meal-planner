import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ふたりごはんプランナー",
  description: "夫婦で共有する予算別献立＆買い物リスト",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
