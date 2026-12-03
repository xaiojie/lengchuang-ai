import type { NextConfig } from "next";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");

const config: NextConfig = {
  ...(basePath ? { basePath } : {}),
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["mysql2", "ssh2"],
  outputFileTracingIncludes: {
    "/api/**": [
      "./node_modules/esbuild/{lib/main.js,package.json}",
      "./node_modules/@esbuild/*/{package.json,bin/esbuild,esbuild.exe}",
      "./node_modules/{parse5,entities}/**/*",
      "./node_modules/{react,react-dom,scheduler}/{package.json,cjs/*.production.js}",
    ],
  },
  experimental: { cpus: 2 },
  async rewrites() {
    const broker = process.env.DSH_LOCAL_BROKER;
    if (!broker || !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(broker)) return [];
    return [{ source: "/runtime/:path*", destination: broker + "/runtime/:path*" }];
  },
};
export default config;
