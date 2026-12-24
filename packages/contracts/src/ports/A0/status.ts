import { z } from "zod";
import { definePort } from "../../core/envelope";

/**
 * The status hub (A0.status): what the panels show of a chat (its jobs, its subagents, its numbers) and of the app (the
 * chats that run, the to-dos, the usage limits), kept by the server and sent over one stream per scope, a section at a
 * time and only when it changed. A page reads a scope and follows its stream in one round trip; after a reconnect it
 * resumes from its last event and reads nothing. Panels that read each of these themselves, every second, kept a
 * cross-border link busy with reads of 15 to 40 s each (2026-12-20).
 */

/**
 * The app's status (`app`), its Workbench's (`threads`, from a server with `host.threads-shared`: what every place that
 * lists threads follows, every open chat among them, without the app's running chats and to-dos; so the sign-ins' ends
 * are in it too) or one chat's (`chat:<thread id>`).
 */
export const StatusScope = z.string().regex(/^(app|threads|chat:[^/]+)$/);
export type StatusScope = z.infer<typeof StatusScope>;

/** A section's name: lowercase words joined by dashes (`jobs`, `usage-control`). */
export const StatusSectionName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);

export const StatusRead = z
  .object({
    /** Each section the server has for the scope now, by name. */
    sections: z.record(StatusSectionName, z.unknown()),
    /** The scope's stream's last event: a follow from it gets every later change. */
    seq: z.int().min(0),
  })
  .strict();
export type StatusRead = z.infer<typeof StatusRead>;

export const StatusChange = z.object({ section: StatusSectionName, value: z.unknown() }).strict();
export type StatusChange = z.infer<typeof StatusChange>;

export const StatusPort = definePort({
  name: "A0.status",
  methods: {
    /**
     * The scope's sections as the server has them. Sent beside a subscribe to the scope's stream (in the same round
     * trip), it answers once the stream's first reads are in, with the seq the stream goes on from.
     */
    read: { args: z.object({ scope: StatusScope }).strict(), result: StatusRead },
  },
  events: {
    /** A section changed: its whole new value. Stream `A0.status/changed/<scope>`. */
    changed: { payload: StatusChange },
  },
});
export type StatusPort = typeof StatusPort;
