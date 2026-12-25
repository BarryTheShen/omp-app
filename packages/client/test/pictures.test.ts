import { describe, expect, test } from "bun:test";
import { AppFailure, PICTURE_PART, PicturePart, pictureAhead } from "@omp-app/contracts";
import { PicturesAhead } from "../src/pictures";

const picture = (parts: number, letter = "a") => ({
  data: letter.repeat((parts - 1) * PICTURE_PART + 20_000),
  mimeType: "image/png",
});

/** A server that takes a part when the test says so, after what is a second and a half by the clock, or `took`. */
function line({ knows = true, took = 1_500 }: { knows?: boolean; took?: number } = {}) {
  let now = 0;
  const asked: { part: PicturePart; answer: (whole: boolean) => void; fail: () => void }[] = [];
  const client = {
    hasCapability: () => knows,
    port: () => ({
      part: (part: PicturePart) =>
        new Promise<{ whole: boolean }>((resolve, reject) => {
          asked.push({
            part,
            answer: (whole) => resolve({ whole }),
            fail: () => reject(new Error("the link is gone")),
          });
        }),
    }),
  };
  return {
    asked,
    pictures: new PicturesAhead(
      client as unknown as ConstructorParameters<typeof PicturesAhead>[0],
      () => now,
    ),
    /** Takes the next one that waits. */
    take: async (whole = false) => {
      now += took;
      asked.shift()?.answer(whole);
      await settled();
    },
  };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("pictures on their way before their message", () => {
  test("few parts are on the line at a time, and the message names the picture once all of it is there", async () => {
    const { asked, pictures, take } = line();
    const image = picture(4);
    pictures.start(image);
    pictures.start(image);
    await settled();
    expect(asked.map(({ part }) => part.at)).toEqual([0, 1]);
    const id = asked[0]?.part.id ?? "";
    expect(PicturePart.safeParse(asked[0]?.part).success).toBe(true);
    const sent: unknown[] = [];
    const answer = pictures.send("chat", [image], async (images) => {
      sent.push(images);
      return "taken";
    });
    await take();
    expect(asked.map(({ part }) => part.at)).toEqual([1, 2]);
    await take();
    expect(asked.map(({ part }) => part.at)).toEqual([2, 3]);
    await take();
    expect(sent).toEqual([]);
    const last = asked[0]?.part;
    expect(last?.data).toBe("a".repeat(20_000));
    await take(true);
    expect(await answer).toBe("taken");
    expect(sent).toEqual([[{ data: pictureAhead(id), mimeType: "image/png" }]]);
  });

  test("a quick line gets one more beside with each answer", async () => {
    const { asked, pictures, take } = line({ took: 30 });
    pictures.start(picture(20));
    await settled();
    expect(asked).toHaveLength(2);
    await take();
    expect(asked).toHaveLength(3);
    await take();
    expect(asked).toHaveLength(4);
  });

  test("a later message of the chat waits for it; one of another chat does not", async () => {
    const { pictures, take } = line();
    const image = picture(1);
    pictures.start(image);
    await settled();
    const left: string[] = [];
    const say = (chat: string, name: string, images: (typeof image)[]) =>
      pictures.send(chat, images, async () => void left.push(name));
    const all = [say("a", "picture", [image]), say("a", "words", []), say("b", "elsewhere", [])];
    await settled();
    expect(left).toEqual(["elsewhere"]);
    await take(true);
    await Promise.all(all);
    expect(left).toEqual(["elsewhere", "picture", "words"]);
  });

  test("a message taken back holds up its chat no longer, and its picture is its box's to let go of", async () => {
    const { asked, pictures, take } = line();
    const image = picture(4);
    pictures.start(image);
    const left: string[] = [];
    let takeBack: (why: Error) => void = () => undefined;
    const taken = pictures.send(
      "a",
      [image],
      async () => void left.push("picture"),
      (wait) => Promise.race([wait, new Promise<never>((_, reject) => (takeBack = reject))]),
    );
    const words = pictures.send("a", [], async () => void left.push("words"));
    await settled();
    expect(left).toEqual([]);
    takeBack(new Error("stopped"));
    await expect(taken).rejects.toThrow("stopped");
    await words;
    expect(left).toEqual(["words"]);
    // Out of the box, the rest of it stays here.
    pictures.drop(image);
    await take();
    expect(asked.map(({ part }) => part.at)).toEqual([1]);
  });

  test("whatever goes wrong on the way, the message goes with its picture inside", async () => {
    const image = picture(1);
    const sentOf = async (pictures: PicturesAhead): Promise<unknown[]> => {
      const sent: unknown[] = [];
      await pictures.send("chat", [image], async (images) => {
        sent.push(images[0]);
      });
      return sent;
    };
    // A server that knows nothing of it is asked nothing.
    const older = line({ knows: false });
    older.pictures.start(image);
    await settled();
    expect(older.asked).toEqual([]);
    expect(await sentOf(older.pictures)).toEqual([image]);
    // The way up failed.
    const failed = line();
    failed.pictures.start(image);
    await settled();
    failed.asked[0]?.fail();
    expect(await sentOf(failed.pictures)).toEqual([image]);
    // Replaced on the way: the new server never had all of it.
    const replaced = line();
    replaced.pictures.start(image);
    await settled();
    await replaced.take(false);
    expect(await sentOf(replaced.pictures)).toEqual([image]);
  });

  test("a server that let go of it gets the message again with the picture inside; another refusal is the caller's", async () => {
    const image = picture(1);
    const refused = (appError: Partial<AppFailure["appError"]>) =>
      new AppFailure({ code: "not_found", message: "no", retryable: true, ...appError });
    const { pictures, take } = line();
    pictures.start(image);
    await settled();
    await take(true);
    const sent: string[] = [];
    await pictures.send("chat", [image], async ([first]) => {
      sent.push(first?.data ?? "");
      if (sent.length === 1) throw refused({ notFoundReason: "picture_gone" });
    });
    expect(sent.map((data) => data.startsWith("ahead:"))).toEqual([true, false]);
    pictures.start(image);
    await settled();
    await take(true);
    const gone = refused({ notFoundReason: "chat_gone" });
    expect(pictures.send("chat", [image], () => Promise.reject(gone))).rejects.toBe(gone);
  });

  test("taken out of the box the rest of it stays here, unless it left with a message", async () => {
    const { asked, pictures, take } = line();
    const out = picture(4);
    const sent = picture(3, "b");
    pictures.start(out);
    await settled();
    pictures.drop(out);
    pictures.start(sent);
    pictures.claim([sent]);
    pictures.drop(sent);
    await take();
    await take();
    // Nothing more of the first; the second begins once the first's last answers are here.
    expect(asked.map(({ part }) => [part.at, part.data[0]])).toEqual([
      [0, "b"],
      [1, "b"],
    ]);
    await take();
    expect(asked.map(({ part }) => part.at)).toEqual([1, 2]);
  });
});
