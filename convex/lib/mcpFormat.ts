// Turning rows into something worth reading: names rather than ids, stage
// labels rather than numbers, dates rather than milliseconds.
import type { Doc, Id } from "../_generated/dataModel";
import { asStage, stageNumberedLabel, type Role } from "./stages";

/** Longest list a tool returns. Claude can narrow the question to see more. */
export const LIST_LIMIT = 50;

/** What `mcp:context` returns: the lookups every tool needs. */
export type Context = {
  season: string | null;
  role: Role | null;
  me: string | null;
  people: { id: string; name: string }[];
  subsystems: { id: Id<"subsystems">; code: string; name: string }[];
  processes: { id: string; name: string }[];
};

export type Names = {
  person(id: string | undefined): string | undefined;
  subsystem(id: string): string;
  process(id: string): string;
};

export function namesFrom(context: Context): Names {
  const people = new Map(context.people.map((p) => [p.id, p.name]));
  const subsystems = new Map<string, string>(
    context.subsystems.map((s) => [s.id, `${s.name} (${s.code})`]),
  );
  const processes = new Map(context.processes.map((p) => [p.id, p.name]));
  return {
    person: (id) =>
      id === undefined ? undefined : (people.get(id) ?? "someone who left"),
    subsystem: (id) => subsystems.get(id) ?? "unknown subsystem",
    process: (id) => processes.get(id) ?? "unknown process",
  };
}

/** Find a subsystem the way people say it: "INT", "intake". */
export function findSubsystem(context: Context, said: string) {
  const wanted = said.trim().toLowerCase();
  const found =
    context.subsystems.find(
      (s) => s.code.toLowerCase() === wanted || s.name.toLowerCase() === wanted,
    ) ?? context.subsystems.find((s) => s.name.toLowerCase().includes(wanted));
  if (!found) {
    const known = context.subsystems.map((s) => `${s.name} (${s.code})`);
    throw new Error(
      `No subsystem called "${said}". There's ${known.join(", ") || "none yet"}.`,
    );
  }
  return found;
}

/** A calendar date, stored as Date.UTC of the date. */
export function day(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 10);
}

/** A moment, for things that happened. */
export function at(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : new Date(ms).toISOString();
}

/** The first LIST_LIMIT, and an honest count of the rest. */
export function capped<T>(rows: T[], limit = LIST_LIMIT) {
  const items = rows.slice(0, limit);
  return {
    showing:
      items.length < rows.length
        ? `${items.length} of ${rows.length} — narrow the question to see the rest`
        : `all ${rows.length}`,
    items,
  };
}

export function partRow(part: Doc<"parts">, names: Names) {
  return {
    id: part._id,
    partNumber: part.partNumber,
    name: part.name,
    subsystem: names.subsystem(part.subsystemId),
    stage: stageNumberedLabel(asStage(part.stage)),
    made: part.qtyMade,
    needed: part.qtyNeeded,
    spares: part.qtySpares || undefined,
    claimedBy: names.person(part.claimedByUserId),
    flags:
      part.flags.length > 0
        ? part.flags.map((f) => ({ kind: f.kind, note: f.note }))
        : undefined,
  };
}

export function todoRow(todo: Doc<"todos">, names: Names) {
  return {
    id: todo._id,
    title: todo.title,
    description: todo.description,
    priority: todo.priority,
    claimedBy: names.person(todo.claimedByUserId),
    doneAt: at(todo.doneAt),
  };
}

export function assemblyRow(assembly: Doc<"subAssemblies">, names: Names) {
  return {
    id: assembly._id,
    partNumber: assembly.partNumber,
    name: assembly.name,
    subsystem: names.subsystem(assembly.subsystemId),
    built: assembly.completedAt !== undefined,
    builtAt: at(assembly.completedAt),
    qtyBuilt: assembly.qtyBuilt,
    qtyNeeded: assembly.qtyNeeded,
    claimedBy: names.person(assembly.claimedByUserId),
  };
}
