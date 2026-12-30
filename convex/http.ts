import { httpRouter } from "convex/server";
import { clerkWebhook } from "./auth";
import {
  oauthStart,
  oauthCallback,
  ext,
  panel,
  syncSelected,
} from "./onshapeOAuth";
import { onshapeWebhook } from "./onshapeWebhook";
import { githubWebhook } from "./github";
import { endpoint, notAllowed, protectedResource } from "./mcp";

const http = httpRouter();

http.route({ path: "/clerk/webhook", method: "POST", handler: clerkWebhook });

// Onshape OAuth (one-time team authorization) + the on-demand sync button.
http.route({
  path: "/onshape/oauth/start",
  method: "GET",
  handler: oauthStart,
});
http.route({
  path: "/onshape/oauth/callback",
  method: "GET",
  handler: oauthCallback,
});
http.route({ path: "/onshape/ext", method: "GET", handler: ext });
// Right-panel app: GET renders the part picker, POST /sync-selected sends the
// selected parts to the tracker's "New from Onshape" queue.
http.route({ path: "/onshape/panel", method: "GET", handler: panel });
http.route({
  path: "/onshape/sync-selected",
  method: "POST",
  handler: syncSelected,
});
// Release webhook. Onshape doesn't sign notifications, so the callback URL
// carries a secret (ONSHAPE_WEBHOOK_SECRET) the way the panel URL does. The
// payload is only an id — everything else is read back from the API — so a
// forged call costs at most one wasted read.
http.route({
  path: "/onshape/webhook",
  method: "POST",
  handler: onshapeWebhook,
});

// GitHub issue/PR sync webhook — verified via the HMAC signature GitHub sends
// in `x-hub-signature-256` (secret = GITHUB_WEBHOOK_SECRET), not app auth.
http.route({ path: "/github/webhook", method: "POST", handler: githubWebhook });

// Claude's way in. Signed in with Clerk OAuth — see mcp.ts.
http.route({ path: "/mcp", method: "POST", handler: endpoint });
http.route({ path: "/mcp", method: "GET", handler: notAllowed });
http.route({ path: "/mcp", method: "DELETE", handler: notAllowed });
http.route({
  path: "/.well-known/oauth-protected-resource/mcp",
  method: "GET",
  handler: protectedResource,
});

export default http;
