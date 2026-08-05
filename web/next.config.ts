import type { NextConfig } from "next";

/**
 * Response headers, set here rather than in vercel.json so they apply in `next
 * dev` and `next start` too -- a header that only exists in production is a
 * header nobody tests.
 *
 * No Content-Security-Policy, and that is a decision rather than an oversight.
 * Next injects inline bootstrap scripts, so a useful CSP needs per-request
 * nonces through proxy.ts, and a CSP added without them either breaks the app
 * or gets neutered with 'unsafe-inline' until it protects nothing. This site
 * has no auth, no user input, and no third-party scripts, so the honest move is
 * to leave it out and say why.
 */
const SECURITY_HEADERS = [
  // The API returns JSON and this app returns HTML; nothing here should ever be
  // sniffed into a different type than it declares.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nothing is embeddable. There is no reason to frame a read-only dashboard,
  // and clickjacking a filter form is not interesting -- but the header costs
  // nothing and removes the question.
  { key: "X-Frame-Options", value: "DENY" },
  // Referrers carry the filter state, which is not sensitive, but it is also
  // not anyone else's business which entity someone was looking at.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
