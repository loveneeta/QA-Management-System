import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: path.join(__dirname),
  reactStrictMode: true,
  poweredByHeader: false,
  // The development badge sat on top of the Home button on phones.
  devIndicators: false,
  // Loaded from node_modules at run time: its zip reader mentions an optional cloud package that is not installed.
  serverExternalPackages: ["exceljs"],
};

export default nextConfig;
