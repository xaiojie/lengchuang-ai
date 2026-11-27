import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["mysql2"],
  experimental: { cpus: 2 },
  async rewrites() {
    const broker = process.env.DSH_LOCAL_BROKER;
    if (!broker || !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(broker)) return [];
    return [{ source: "/runtime/:path*", destination: broker + "/runtime/:path*" }];
  },
};
export default config;
