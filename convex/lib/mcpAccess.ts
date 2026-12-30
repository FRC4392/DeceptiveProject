// What Claude may touch.
//
// Someone who connects Claude signs in with Clerk, and Convex accepts the
// token Claude gets back. Convex accepts it everywhere, though, not only at
// /mcp: without this list, a connection we call read-only could call
// `parts:remove` straight on the deployment. So a Claude token is nobody at
// all, except inside the functions named here. See `getIdentity` in auth.ts.
import type { UserIdentity } from "convex/server";

/** Everything the MCP tools read, and so everything a Claude token can. */
const MCP_READS: ReadonlySet<string> = new Set([
  "cots:list",
  "dashboard:summary",
  "mcp:context",
  "parts:get",
  "parts:headsUp",
  "parts:history",
  "parts:list",
  "parts:listMine",
  "parts:notes",
  "parts:problems",
  "parts:search",
  "schedule:get",
  "subAssemblies:list",
  "subAssemblies:listMine",
  "subsystems:list",
  "subsystems:progress",
  "todos:list",
  "todos:listMine",
  "todos:notes",
]);

/** The switch: off unless the deployment says otherwise. */
export function mcpEnabled(): boolean {
  return process.env.MCP_ENABLED === "true";
}

/**
 * Whether this is a token Clerk issued to an app like Claude, rather than the
 * website's own session. OAuth access tokens always name the app they were
 * issued to; session tokens never do.
 */
export function isMcpIdentity(identity: UserIdentity): boolean {
  return (
    identity.client_id !== undefined ||
    identity.clientId !== undefined ||
    identity.scope !== undefined ||
    identity.scp !== undefined
  );
}

export function mcpMayCall(functionName: string): boolean {
  return mcpEnabled() && MCP_READS.has(functionName.replace(/\.js:/, ":"));
}
