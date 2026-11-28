import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source; let Next transpile them.
  transpilePackages: ["@clipalchemy/contract", "@clipalchemy/db"],
  // Pin Turbopack's workspace root to the monorepo root so it resolves the
  // pnpm workspace correctly under Vercel's build (otherwise it mis-infers
  // the root from the app directory and fails to find the next package).
  // Thumbnails are uploaded to Vercel Blob public stores (`<store>.public.blob.vercel-storage.com`).
  images: {
    remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com" }],
  },
  turbopack: {
    root: fileURLToPath(new URL("../..", import.meta.url)),
  },
};

export default nextConfig;
