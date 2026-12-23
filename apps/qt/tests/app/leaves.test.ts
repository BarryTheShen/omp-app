import { afterAll, beforeAll, test } from "bun:test";
import { DOINGS, megabytes } from "./doings";
import { HAS_OWN, type Own, openOwn } from "./own";

/** What each thing a person does leaves in memory, done `OMP_TEST_REPEAT` times one after the other (after ten that count
 *  for what it makes once): MB for a hundred times, printed. */
const REPEAT = Number(process.env.OMP_TEST_REPEAT ?? 0);
let own: Own | undefined;
beforeAll(async () => {
  if (HAS_OWN && REPEAT > 0) own = await openOwn();
}, 300_000);
afterAll(() => own?.close(), 60_000);

for (const doing of DOINGS)
  test.if(HAS_OWN && REPEAT > 0 && !/nothing|the line away/.test(doing.name))(
    doing.name,
    async () => {
      if (own === undefined) throw new Error("the app did not open");
      const { app } = own;
      const pid = app.pid ?? 0;
      const times = async (count: number): Promise<void> => {
        for (let done = 0; done < count; done += 1) await doing.run(own as Own);
        await app.settle(3_000);
      };
      await times(10);
      const before = megabytes(pid);
      await times(REPEAT);
      const after = megabytes(pid);
      const each = Math.round(((after - before) / REPEAT) * 100);
      console.log(`${doing.name}: ${before} to ${after} MB, ${each} MB for a hundred`);
    },
    1_200_000,
  );
