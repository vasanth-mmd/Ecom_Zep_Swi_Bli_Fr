import type { Metadata } from "next";
import "./globals.css";
import Providers from "./providers";

export const metadata: Metadata = {
  title: "Swiggy, Zepto & Blinkit Fill Rate Intelligence · Milky Mist",
  description: "Unified quick commerce PO fulfilment and automated analytics dashboard for Milky Mist",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

