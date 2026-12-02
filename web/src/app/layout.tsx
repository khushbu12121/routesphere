import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "RouteSphere — Fleet & Delivery Operations",
  description: "Shipments, fleet, dispatch and delivery tracking.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans text-[14px]">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
