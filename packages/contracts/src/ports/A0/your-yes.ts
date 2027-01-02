import { z } from "zod";
import type { PortClient, PortHandlers } from "../../core/envelope";
import { definePort } from "../../core/envelope";

/**
 * What chats and agents do only after the person's own yes: lines in their words, told to every chat as it starts. Only
 * the person changes them, on a device whose words count as theirs (`A0.devices.vouched`).
 */
export const YOUR_YES_LINES_MAX = 20;
export const YOUR_YES_LINE_MAX = 200;

export const YourYes = z.object({
  lines: z.array(z.string()),
  /** The app's own list, for going back to it. */
  standard: z.array(z.string()),
  /** The person's list was changed by something else than them: the app's own holds until they save one again. */
  lost: z.boolean(),
});
export type YourYes = z.infer<typeof YourYes>;

export const YourYesPort = definePort({
  name: "A0.yourYes",
  methods: {
    read: { args: z.strictObject({}), result: YourYes, capability: "host.your-yes" },
    /** The whole list anew; an empty one: nothing needs their yes. */
    save: {
      args: z.strictObject({
        lines: z
          .array(
            z.string().trim().min(1).max(YOUR_YES_LINE_MAX).regex(/^.*$/, "One action per line"),
          )
          .max(YOUR_YES_LINES_MAX),
      }),
      result: YourYes,
      capability: "host.your-yes",
    },
  },
  events: { changed: { payload: YourYes, capability: "host.your-yes" } },
});
export type YourYesPort = typeof YourYesPort;
export type YourYesClient = PortClient<YourYesPort>;
export type YourYesHandlers<Context> = PortHandlers<YourYesPort, Context>;
