// @vitest-environment edge-runtime
/// <reference types="vite/client" />
//
// Claude's way in: who gets through the door, what a Claude token can reach
// once it's through, and what the tools say.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const sources = import.meta.glob<string>("./**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const ISSUER = "https://example.clerk.accounts.dev";
const RESOURCE = "https://example.convex.site/mcp";
const CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";

beforeEach(() => {
  vi.stubEnv("MCP_ENABLED", "true");
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
});
afterEach(() => vi.unstubAllEnvs());

type T = ReturnType<typeof convexTest>;
type Caller = Pick<T, "fetch">;

function website(subject: string, role: "mentor" | "student" = "student") {
  return {
    subject,
    issuer: ISSUER,
    name: subject,
    email: `${subject}@example.com`,
    role,
  };
}

/** What Convex makes of the token Clerk gives Claude: no name, no role. */
function claude(subject: string) {
  return {
    subject,
    issuer: ISSUER,
    client_id: CLIENT,
    scope: "profile email offline_access",
  };
}

function post(caller: Caller, method: string, params: object = {}) {
  return caller.fetch("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function callTool(caller: Caller, name: string, args: object = {}) {
  const res = await post(caller, "tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text };
}

async function ask(caller: Caller, name: string, args: object = {}) {
  const { isError, text } = await callTool(caller, name, args);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}

async function seeded() {
  const t = convexTest(schema, modules);
  const mentor = t.withIdentity(website("mentor_1", "mentor"));
  await mentor.mutation(api.auth.storeCurrentUser, {});
  await mentor.mutation(api.seasons.seedDefaults, {
    year: "27",
    name: "2027 robot",
  });
  const [subsystem] = await mentor.query(api.subsystems.list, {});
  const [process] = await mentor.query(api.shop.listProcessTypes, {});
  const { partId, partNumber } = await mentor.mutation(
    api.parts.createWithNumber,
    {
      subsystemId: subsystem._id,
      name: "Side plate",
      processTypeId: process._id,
      qtyNeeded: 2,
    },
  );
  await mentor.mutation(api.parts.addNote, { partId, body: "Check the holes" });
  await mentor.mutation(api.parts.reportProblem, { partId, reason: "broke" });
  const todoId = await mentor.mutation(api.todos.create, {
    title: "Order bearings",
  });
  await mentor.mutation(api.todos.addNote, { todoId, body: "Six of them" });
  await mentor.mutation(api.todos.claim, { id: todoId });
  await mentor.mutation(api.cots.create, {
    subsystemId: subsystem._id,
    name: "Bearing",
    qtyNeeded: 6,
  });
  const phaseId = await mentor.mutation(api.schedule.createPhase, {
    name: "Build",
  });
  await mentor.mutation(api.schedule.createTask, {
    phaseId,
    name: "Weld frame",
    start: Date.UTC(2027, 0, 9),
    end: Date.UTC(2027, 0, 12),
  });
  await t
    .withIdentity(website("student_1"))
    .mutation(api.auth.storeCurrentUser, {});
  return {
    t,
    mentor,
    subsystem,
    partId,
    partNumber,
    todoId,
    claudeMentor: t.withIdentity(claude("mentor_1")),
    claudeStudent: t.withIdentity(claude("student_1")),
  };
}

describe("the door", () => {
  test("signed out gets a 401 that points at the sign-in metadata", async () => {
    const t = convexTest(schema, modules);
    const res = await post(t, "tools/list");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer resource_metadata="https://example.convex.site/.well-known/oauth-protected-resource/mcp"',
    );
  });

  test("the metadata names this endpoint and Clerk", async () => {
    const t = convexTest(schema, modules);
    const res = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    expect(await res.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
    });
  });

  test("a website session isn't a Claude token", async () => {
    const t = convexTest(schema, modules);
    const res = await post(t.withIdentity(website("a")), "tools/list");
    expect(res.status).toBe(401);
  });

  test("GET and DELETE are refused", async () => {
    const t = convexTest(schema, modules);
    for (const method of ["GET", "DELETE"]) {
      expect((await t.fetch("/mcp", { method })).status).toBe(405);
    }
  });

  test("switched off, there's nothing here and the token reads nothing", async () => {
    const { t, claudeMentor } = await seeded();
    vi.stubEnv("MCP_ENABLED", "");
    expect((await post(claudeMentor, "tools/list")).status).toBe(404);
    const metadata = "/.well-known/oauth-protected-resource/mcp";
    expect((await t.fetch(metadata)).status).toBe(404);
    expect(await claudeMentor.query(api.parts.list, {})).toEqual([]);
  });
});

describe("a Claude token used directly, not through /mcp", () => {
  test("reads only what the tools read", async () => {
    const { claudeMentor } = await seeded();
    expect(await claudeMentor.query(api.parts.list, {})).toHaveLength(1);

    // Emails, and what mentors see behind the admin pages.
    expect(await claudeMentor.query(api.users.list, {})).toEqual([]);
    expect(await claudeMentor.query(api.auth.currentUser, {})).toBeNull();
    expect(await claudeMentor.query(api.subsystems.nextNumbers, {})).toEqual(
      [],
    );
    expect(await claudeMentor.query(internal.auth.callerRole, {})).toBeNull();
  });

  test("changes nothing, even for a mentor", async () => {
    const { mentor, claudeMentor, partId, todoId } = await seeded();
    const refused = [
      () => claudeMentor.mutation(api.parts.remove, { partId }),
      () => claudeMentor.mutation(api.parts.claim, { partId }),
      () => claudeMentor.mutation(api.parts.addNote, { partId, body: "hi" }),
      () => claudeMentor.mutation(api.todos.create, { title: "x" }),
      () => claudeMentor.mutation(api.todos.remove, { id: todoId }),
      () =>
        claudeMentor.mutation(api.settings.set, { key: "apiLimit", value: 1 }),
      () => claudeMentor.mutation(api.auth.storeCurrentUser, {}),
      () => claudeMentor.action(api.auth.syncUsersFromClerk, {}),
      () => claudeMentor.action(api.github.importIssues, { repo: "a/b" }),
    ];
    for (const attempt of refused) {
      await expect(attempt()).rejects.toThrow(
        /Not authenticated|requires|mentor|lead/i,
      );
    }
    expect(await mentor.query(api.parts.list, {})).toHaveLength(1);
    expect(await mentor.query(api.todos.list, {})).toHaveLength(1);
  });

  test("no function asks who's calling behind the guard's back", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !/\.test\.ts$|_generated|lib\/auth\.ts$/.test(path))
      .filter(([, source]) => /\bauth\s*\.\s*getUserIdentity/.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});

describe("the tools", () => {
  test("are all marked read-only", async () => {
    const { claudeStudent } = await seeded();
    const { result } = await (await post(claudeStudent, "tools/list")).json();
    expect(result.tools).toHaveLength(9);
    for (const tool of result.tools) {
      expect(tool.annotations.readOnlyHint, tool.name).toBe(true);
      expect(tool.title, tool.name).toBeTruthy();
    }
  });

  test("answer in names and dates", async () => {
    const { claudeMentor, partNumber, subsystem } = await seeded();

    const summary = await ask(claudeMentor, "season_summary");
    expect(summary.season).toBe("2027 robot");
    expect(summary.you).toEqual({ name: "mentor_1", role: "mentor" });
    expect(summary.parts.total).toBe(1);

    const found = await ask(claudeMentor, "search_parts", {
      subsystem: subsystem.code.toLowerCase(),
      stage: 1,
    });
    expect(found.showing).toBe("all 1");
    expect(found.items[0]).toMatchObject({
      partNumber,
      stage: "1. In design",
      subsystem: `${subsystem.name} (${subsystem.code})`,
    });
    const later = await ask(claudeMentor, "search_parts", { stage: 5 });
    expect(later.items).toEqual([]);

    const part = await ask(claudeMentor, "get_part", { partNumber });
    expect(part.notes.items[0]).toMatchObject({
      by: "mentor_1",
      body: "Check the holes",
    });
    expect(part.problems.items[0]).toMatchObject({
      reason: "broke",
      open: true,
    });

    const todos = await ask(claudeMentor, "list_todos", { withNotes: true });
    expect(todos.items[0]).toMatchObject({
      title: "Order bearings",
      claimedBy: "mentor_1",
      notes: [{ by: "mentor_1", body: "Six of them" }],
    });

    const schedule = await ask(claudeMentor, "get_schedule");
    expect(schedule.tasks.items[0]).toMatchObject({
      name: "Weld frame",
      phase: "Build",
      start: "2027-01-09",
      end: "2027-01-12",
    });

    const orders = await ask(claudeMentor, "list_orders", { status: "needed" });
    expect(orders.items[0]).toMatchObject({ name: "Bearing", needed: 6 });

    const assemblies = await ask(claudeMentor, "list_sub_assemblies", {
      subsystem: subsystem.name,
    });
    expect(assemblies.items[0]).toMatchObject({ built: false });

    const mine = await ask(claudeMentor, "my_work");
    expect(mine.todos.items).toHaveLength(1);
    expect(mine.parts.items).toEqual([]);
  });

  test("keep the lead's list to leads, and say so", async () => {
    const { claudeMentor, claudeStudent } = await seeded();
    expect((await ask(claudeMentor, "heads_up")).items).toHaveLength(1);
    expect((await ask(claudeStudent, "heads_up")).message).toMatch(
      /Only leads and mentors/,
    );
  });

  test("never give out an email, even as someone's name", async () => {
    const { t, claudeMentor, partNumber } = await seeded();
    await t.run(async (ctx) => {
      const [user] = await ctx.db.query("users").take(1);
      await ctx.db.patch(user._id, { name: user.email });
    });
    const calls: [string, object][] = [
      ["season_summary", {}],
      ["search_parts", {}],
      ["get_part", { partNumber }],
      ["list_sub_assemblies", {}],
      ["get_schedule", {}],
      ["list_todos", { withNotes: true, includeDone: true }],
      ["list_orders", {}],
      ["heads_up", {}],
      ["my_work", {}],
    ];
    for (const [name, args] of calls) {
      const { text } = await callTool(claudeMentor, name, args);
      expect(text, name).not.toContain("@");
    }
  });

  test("cap a long list and say how much is missing", async () => {
    const { mentor, claudeMentor } = await seeded();
    for (let i = 0; i < 55; i++) {
      await mentor.mutation(api.todos.create, { title: `Job ${i}` });
    }
    const todos = await ask(claudeMentor, "list_todos");
    expect(todos.items).toHaveLength(50);
    expect(todos.showing).toMatch(/^50 of 56/);
  });

  test("explain an unknown subsystem or part", async () => {
    const { claudeMentor, subsystem } = await seeded();
    const { isError, text } = await callTool(claudeMentor, "search_parts", {
      subsystem: "zzz",
    });
    expect(isError).toBe(true);
    expect(text).toContain(subsystem.name);
    const none = await ask(claudeMentor, "get_part", { partNumber: "zzz-9" });
    expect(none.message).toMatch(/No part matches/);
  });
});
