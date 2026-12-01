import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Exhume | Graveyard scan for dead npm dependencies",
  description:
    "Scan a GitHub repository or package.json and see which npm dependencies are dead, at risk, or healthy, with the reasons for each verdict.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
