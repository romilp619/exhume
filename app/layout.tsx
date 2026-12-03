import type { Metadata } from "next";
import { Cinzel, Inter } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const display = Cinzel({
  subsets: ["latin"],
  weight: ["700"],
  variable: "--font-cinzel",
  display: "swap",
});

const body = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Exhume | Graveyard scan for dead npm dependencies",
  description:
    "Scan a GitHub repository or package.json and see which npm dependencies are dead, at risk, or healthy, with the reasons for each verdict.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body className="min-h-screen bg-night font-sans text-mist antialiased">
        {children}
      </body>
    </html>
  );
}
