import type { Metadata } from "next";
import "./globals.css";
import { WorkspaceVitals } from "@/components/WorkspaceVitals";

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
        {process.env.NEXT_PUBLIC_ENABLE_WORKSPACE_VITALS==="true" && <WorkspaceVitals/>}
      </body>
    </html>
  );
}
