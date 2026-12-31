import { describe, expect, it } from "vitest";
import { resultImagesOf } from "./util";

const picture = { type: "image" as const, data: "c2hlZXQ=", mimeType: "image/webp" };

describe("the pictures of a result", () => {
	it("takes the sheet of frames of a film that went to the model as itself", () => {
		const film = { type: "video", mimeType: "video/mp4", videoId: "clip", preview: picture };
		expect(resultImagesOf({ content: [{ type: "text", text: "Video: clip.mp4" }, film] })).toEqual([picture]);
	});

	it("shows nothing for a film without a sheet, nor for a sound", () => {
		const content = [
			{ type: "video", mimeType: "video/mp4" },
			{ type: "audio", data: "c291bmQ=", mimeType: "audio/wav" },
		];
		expect(resultImagesOf({ content })).toEqual([]);
	});
});
