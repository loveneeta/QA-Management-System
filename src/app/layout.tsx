import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "QA Management System",
  description: "Multi-company Quality Assurance Platform for Manufacturing Operations",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-qa-bg text-qa-text antialiased min-h-screen">
        {children}
      </body>
    </html>
  );
}
