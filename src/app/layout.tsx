import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font" });
export const metadata: Metadata = {
  title: "FairShift",
  description: "An AI agent that repairs a judging schedule when judges drop out, so every team still gets a fair review.",
};
export const viewport: Viewport = { themeColor: "#223350" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
