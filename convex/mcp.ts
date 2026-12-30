// The MCP endpoint: how Claude reads the tracker.
//
// People add https://<deployment>.convex.site/mcp to Claude and sign in with
// Clerk. Every request carries the token Clerk gave Claude, Convex verifies it
// (auth.config.ts), and the tools in lib/mcpTools.ts run as that person.
//
// Stateless: a fresh server per request, one JSON answer, no sessions.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { v } from "convex/values";
import { httpAction, internalQuery } from "./_generated/server";
import { canRead, getUserId, hasMcpSession, readerRole } from "./lib/auth";
import { mcpEnabled } from "./lib/mcpAccess";
import { buildServer } from "./lib/mcpTools";
import { activeSeason } from "./lib/season";

const PEOPLE_LIMIT = 500;

/**
 * The names behind the ids, and who's asking. Its own query rather than
 * `users.list` so that a Claude token never reaches anyone's email.
 */
export const context = internalQuery({
  args: {},
  returns: v.object({
    season: v.union(v.string(), v.null()),
    role: v.union(
      v.literal("student"),
      v.literal("lead"),
      v.literal("mentor"),
      v.literal("admin"),
      v.null(),
    ),
    me: v.union(v.string(), v.null()),
    people: v.array(v.object({ id: v.string(), name: v.string() })),
    subsystems: v.array(
      v.object({ id: v.id("subsystems"), code: v.string(), name: v.string() }),
    ),
    processes: v.array(
      v.object({ id: v.id("processTypes"), name: v.string() }),
    ),
  }),
  handler: async (ctx) => {
    if (!(await canRead(ctx))) {
      return {
        season: null,
        role: null,
        me: null,
        people: [],
        subsystems: [],
        processes: [],
      };
    }
    const season = await activeSeason(ctx);
    const userId = await getUserId(ctx);
    // Someone with no name in Clerk is stored under their email.
    const people = (await ctx.db.query("users").take(PEOPLE_LIMIT)).map(
      (u) => ({
        id: u.authId,
        name: u.name.includes("@") ? "a teammate with no name set" : u.name,
      }),
    );
    const subsystems = season
      ? await ctx.db
          .query("subsystems")
          .withIndex("by_season", (q) => q.eq("seasonId", season._id))
          .collect()
      : [];
    const processes = await ctx.db.query("processTypes").collect();
    return {
      season: season?.name ?? null,
      role: await readerRole(ctx),
      me: people.find((p) => p.id === userId)?.name ?? null,
      people,
      subsystems: subsystems
        .sort((a, b) => a.order - b.order)
        .map((s) => ({ id: s._id, code: s.code, name: s.name })),
      processes: processes.map((p) => ({ id: p._id, name: p.name })),
    };
  },
});

/**
 * This endpoint's address, which Claude's token has to be issued for. Must
 * match the audience in auth.config.ts. Convex sets CONVEX_SITE_URL itself.
 */
function resourceUrl(): string {
  return `${process.env.CONVEX_SITE_URL}/mcp`;
}

function off(): Response {
  return new Response("Not found", { status: 404 });
}

/** RFC 9728: tells Claude which server to sign in with. */
export const protectedResource = httpAction(async () => {
  if (!mcpEnabled()) return off();
  return Response.json({
    resource: resourceUrl(),
    authorization_servers: [process.env.CLERK_JWT_ISSUER_DOMAIN],
    scopes_supported: ["profile", "email", "offline_access"],
    bearer_methods_supported: ["header"],
  });
});

export const endpoint = httpAction(async (ctx, request) => {
  if (!mcpEnabled()) return off();
  if (!(await hasMcpSession(ctx))) {
    // It has to be a 401 with this header: it's what makes Claude start, or
    // renew, a sign-in.
    const { origin, pathname } = new URL(resourceUrl());
    const metadata = `${origin}/.well-known/oauth-protected-resource${pathname}`;
    return new Response("Sign in to use the tracker.", {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` },
    });
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await buildServer(ctx).connect(transport);
  return transport.handleRequest(request);
});

/** No sessions, so there's no stream to GET and nothing to DELETE. */
export const notAllowed = httpAction(
  async () => new Response(null, { status: 405, headers: { Allow: "POST" } }),
);
