import type { AuthConfig } from "convex/server";

export default {
  providers: [
    // The website's own Clerk session tokens.
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
    // OAuth access tokens Clerk issues to Claude for the MCP endpoint. Same
    // issuer, different audience: `applicationID` is what stops a token meant
    // for some other service from working here, so never leave it out. Convex
    // sets CONVEX_SITE_URL itself. Must match `resourceUrl` in mcp.ts.
    {
      type: "customJwt",
      issuer: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      jwks: `${process.env.CLERK_JWT_ISSUER_DOMAIN!}/.well-known/jwks.json`,
      algorithm: "RS256",
      applicationID: `${process.env.CONVEX_SITE_URL!}/mcp`,
    },
  ],
} satisfies AuthConfig;
