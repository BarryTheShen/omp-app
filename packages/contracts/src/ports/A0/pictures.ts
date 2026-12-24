import { z } from "zod";
import { definePort, type PortClient, type PortHandlers } from "../../core/envelope";

/** A picture's base64 in one part: on a thin line another call waits for no more than two of them. */
export const PICTURE_PART = 32 * 1024;
/** The most parts of a picture: 14 MB of base64, which is a message's 10 MB of bytes. */
const PARTS_MAX = 448;

const PictureId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
/** One of a picture's `parts`, by its place. */
export const PicturePart = z.strictObject({
  /** Given by the app, for this one time the picture goes up. */
  id: PictureId,
  at: z
    .int()
    .min(0)
    .max(PARTS_MAX - 1),
  parts: z.int().min(1).max(PARTS_MAX),
  data: z.string().min(1).max(PICTURE_PART),
});
export type PicturePart = z.infer<typeof PicturePart>;
const AHEAD = "ahead:";

/** What a message has in a picture's place when the picture went ahead of it: no base64 holds a colon. */
export const pictureAhead = (id: string): string => `${AHEAD}${id}`;
/** The id a picture went ahead under, when a message names it so; null for the picture itself. */
export const aheadId = (data: string): string | null =>
  data.startsWith(AHEAD) ? data.slice(AHEAD.length) : null;

/**
 * Pictures go up as soon as they are in a message box, not with the message: 325 KB took 4 s from Send over a phone's line.
 * A message then names them (`pictureAhead`) wherever it has `images`, and the server puts them back in before anything
 * reads the message. It keeps them for a while only; one it has no more is refused as `picture_gone`, and the message is
 * sent with its pictures inside.
 */
export const PicturesPort = definePort({
  name: "A0.pictures",
  methods: {
    /** In any order; the same one again changes nothing. */
    part: {
      args: PicturePart,
      result: z.strictObject({ whole: z.boolean() }),
      capability: "host.pictures-ahead",
    },
  },
  events: {},
});
export type PicturesPort = typeof PicturesPort;
export type PicturesClient = PortClient<PicturesPort>;
export type PicturesHandlers<Context> = PortHandlers<PicturesPort, Context>;
