// Zepto Trade Automation Next.js Config
/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // src/instrumentation.ts: reconnects the linked WhatsApp and runs the
    // auto-send timer when the site runs on the automation laptop.
    instrumentationHook: true,
  },
  async redirects() {
    return [
      // The Overview page (src/app/dashboard/page.tsx) is disabled: /dashboard
      // now opens the FR % Summary. Delete this entry to bring Overview back.
      // permanent: false so browsers don't cache it if that ever happens.
      { source: "/dashboard", destination: "/dashboard/fry-summary", permanent: false },
    ];
  },
  async rewrites() {
    return {
      // beforeFiles is REQUIRED here: these paths exist as physical files in
      // /public, and Next serves public files before normal rewrites. beforeFiles
      // rewrites run first, so the database-backed API wins over the old files.
      beforeFiles: [
        { source: "/app/data.json", destination: "/api/data" },
        { source: "/app/data.js", destination: "/api/datajs" },
      ],
    };
  },
};

export default nextConfig;
  