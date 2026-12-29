/** The lock pi's own terminal program takes on its file of sign-ins, as far as it is used here. */
declare module "proper-lockfile" {
  export function lock(
    file: string,
    options: {
      readonly stale: number;
      readonly retries: {
        readonly retries: number;
        readonly minTimeout: number;
        readonly maxTimeout: number;
      };
    },
  ): Promise<() => Promise<void>>;
}

/** pi's plugins (`plugins.ts`), which come without types. */
declare module "pi-web-access/dist/index.js";
declare module "pi-background-tasks/dist/extensions/background-tasks.js";
