import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page, WebSocketRoute } from "@playwright/test";
import { anyByte, png } from "./png";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * Files attached to a message (#2830), in the new UI on real omp with the fake model. Any file is uploaded to the chat's
 * own folder on the server (omp's `local://`) as it is attached, the message names it, and omp reads it there; the sent
 * message shows it as a chip that opens it, and Edit brings it back to the box as a file, not as text.
 */

const box = (page: Page) => page.getByRole("textbox", { name: "Message" }).first();
const MARKER = "attached marker 2830\n";

/** Opens the app with each upload chunk held back 400 ms while `slow.uploads` is set, so an upload takes a moment. */
async function openApp(
  realApp: {
    open: (options: {
      path: string;
      beforeLoad: (page: Page) => Promise<unknown>;
    }) => Promise<Page>;
  },
  slow: { uploads: boolean },
): Promise<Page> {
  return realApp.open({
    path: "/",
    beforeLoad: (opened) =>
      opened.routeWebSocket(
        () => true,
        (webSocket) => {
          const server = webSocket.connectToServer();
          webSocket.onMessage((message) => {
            const chunk =
              typeof message === "string" &&
              message.includes('"port":"A1.workspaceFiles"') &&
              message.includes('"method":"writeChunk"');
            if (slow.uploads && chunk) setTimeout(() => server.send(message), 400);
            else server.send(message);
          });
          server.onMessage((message) => webSocket.send(message));
        },
      ),
  });
}

realTest(
  "a file attached with the paperclip is uploaded, omp reads it as local://, and the sent message shows it as a chip that opens it",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const page = await openApp(realApp, { uploads: false });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

    // The paperclip, on a computer too: its picker takes any kind of file.
    await expect(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    const picker = page.getByLabel("Files to attach");
    expect(await picker.getAttribute("accept")).toBeNull();
    await picker.setInputFiles({
      name: "notes 1.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(MARKER),
    });
    const attached = page.getByRole("list", { name: "Attachments" });
    // Uploaded: its chip shows its size.
    await expect(attached.getByRole("listitem").filter({ hasText: "notes 1.txt" })).toContainText(
      "21 B",
      { timeout: 30_000 },
    );

    await box(page).fill('call_tool read {"path":"local://notes 1.txt"}');
    await box(page).press("Enter");
    const transcript = page.getByRole("region", { name: "Transcript" });
    // omp read the file from the chat's folder: only the file holds the marker.
    await expect(transcript.getByText(/tool said:/).first()).toBeVisible({ timeout: 60_000 });
    await expect(transcript).toContainText(MARKER.trim());
    await expect(attached).toHaveCount(0);

    // The sent message shows the file as a chip, not the paragraph that names it.
    const sentFiles = transcript.getByRole("list", { name: "Attached files" });
    const chip = sentFiles.getByRole("button", { name: "Open notes 1.txt" });
    await expect(chip).toBeVisible();
    await expect(
      transcript.getByText("Attached files (in this chat's local:// folder):"),
    ).toHaveCount(0);
    await chip.click();
    const opened = page.getByRole("region", { name: "File notes 1.txt" });
    await expect(opened).toContainText(MARKER.trim());
    const download = page.waitForEvent("download");
    await opened.getByRole("button", { name: "Download" }).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe("notes 1.txt");
    expect(await readFile(await saved.path())).toEqual(Buffer.from(MARKER));
    expect(realApp.problems).toEqual([]);
  },
);

realTest(
  "Send pressed while a file uploads sends once it is up, and Edit brings the sent message's file back as a file",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const slow = { uploads: false };
    const page = await openApp(realApp, slow);
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

    // Three chunks, each held back: the upload takes over a second.
    slow.uploads = true;
    await page.getByLabel("Files to attach").setInputFiles({
      name: "data.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(1200 * 1024, 7),
    });
    const attached = page.getByRole("list", { name: "Attachments" });
    const fileChip = attached.getByRole("listitem").filter({ hasText: "data.bin" });
    await expect(fileChip).toContainText("%");
    await box(page).fill("hello");
    await box(page).press("Enter");
    await expect(page.getByText("Sends when the files are uploaded")).toBeVisible();
    // Once it is up, the message goes, its file with it.
    const transcript = page.getByRole("region", { name: "Transcript" });
    await expect(transcript.getByText("pong")).toBeVisible({ timeout: 60_000 });
    slow.uploads = false;
    const sentFiles = transcript.getByRole("list", { name: "Attached files" });
    await expect(sentFiles.getByRole("button", { name: "Open data.bin" })).toBeVisible();
    await expect(attached).toHaveCount(0);

    // Edit: the text comes back as text, the file as a file in the box, as it is in the chat's folder.
    await page.getByRole("button", { name: "Edit this message" }).first().click();
    await expect(box(page)).toHaveValue("hello");
    await expect(fileChip).toContainText("1.2 MB");
    expect(realApp.problems).toEqual([]);
  },
);

realTest(
  "a file goes up whole over a line that is cut in the middle, takes an answer away, or is away as the file is attached",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const links = new Set<WebSocketRoute>();
    let away = false;
    /** The chunk of the next upload the line goes with, before it reaches the server or before its answer comes back. */
    let goes: { chunk: number; readonly after: "nothing" | "chunk" } | null = null;
    const cut = (): void => {
      away = true;
      for (const link of links) void link.close();
      links.clear();
      setTimeout(() => {
        away = false;
      }, 3_000);
    };
    const page = await realApp.open({
      path: "/",
      beforeLoad: (opened) =>
        opened.routeWebSocket(
          () => true,
          (link) => {
            if (away) return void link.close();
            links.add(link);
            const server = link.connectToServer();
            link.onMessage((message) => {
              if (goes !== null && String(message).includes('"method":"writeChunk"'))
                goes.chunk -= 1;
              if (goes?.chunk !== 0) return server.send(message);
              if (goes.after === "chunk") server.send(message);
              goes = null;
              cut();
            });
            server.onMessage((message) => {
              if (links.has(link)) link.send(message);
            });
          },
        ),
    });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

    const attached = page.getByRole("list", { name: "Attachments" });
    const files = ["cut.bin", "unanswered.bin", "away.bin"].map((name) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: randomBytes(1_700_000),
    }));
    for (const file of files) {
      if (file.name === "cut.bin") goes = { chunk: 3, after: "nothing" };
      else if (file.name === "unanswered.bin") goes = { chunk: 2, after: "chunk" };
      else cut();
      await page.getByLabel("Files to attach").setInputFiles(file);
      const chip = attached.getByRole("listitem").filter({ hasText: file.name });
      await expect(chip).toContainText("1.6 MB", { timeout: 30_000 });
      expect(goes).toBeNull();
    }

    await box(page).fill("hello");
    await box(page).press("Enter");
    const transcript = page.getByRole("region", { name: "Transcript" });
    await expect(transcript.getByText("pong")).toBeVisible({ timeout: 60_000 });
    for (const { name, buffer } of files) {
      await transcript.getByRole("button", { name: `Open ${name}` }).click();
      const download = page.waitForEvent("download");
      const shown = page.getByRole("region", { name: `File ${name}` });
      await shown.getByRole("button", { name: "Download" }).click();
      expect((await readFile(await (await download).path())).equals(buffer)).toBe(true);
      await shown.getByRole("button", { name: "Close the file" }).click();
    }
    expect(realApp.problems).toEqual([]);
  },
);

realTest(
  "a file a file manager copied pastes into the box as a file, not as its path; text with a picture of it stays text (#2833), and goes as a file when it is as long as one",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const page = await openApp(realApp, { uploads: false });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    const paste = (parts: {
      readonly file: { readonly name: string; readonly type: string; readonly text: string };
      readonly uriList: string;
      readonly text: string;
    }) =>
      box(page).evaluate((element, { file, uriList, text }) => {
        const data = new DataTransfer();
        data.items.add(new File([file.text], file.name, { type: file.type }));
        if (uriList !== "") data.setData("text/uri-list", uriList);
        data.setData("text/plain", text);
        element.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, parts);

    // A file manager's copy, as a browser hands it to the page: the file, its address, and its path as text.
    await paste({
      file: { name: "copied 2833.txt", type: "text/plain", text: MARKER },
      uriList: "file:///home/someone/copied%202833.txt",
      text: "/home/someone/copied 2833.txt",
    });
    const attached = page.getByRole("list", { name: "Attachments" });
    await expect(
      attached.getByRole("listitem").filter({ hasText: "copied 2833.txt" }),
    ).toContainText("21 B", { timeout: 30_000 });
    await expect(box(page)).toHaveValue("");

    // A spreadsheet's cells come as text with a picture of them: the text is what was meant, no file is attached.
    await paste({
      file: { name: "image.png", type: "image/png", text: "not a picture" },
      uriList: "",
      text: "first cell\tsecond cell",
    });
    await page.waitForTimeout(1000);
    await expect(attached.getByRole("listitem")).toHaveCount(1);

    // As long as a whole file: it goes as one, and the box stays free for what to do with it.
    await paste({
      file: { name: "image.png", type: "image/png", text: "not a picture" },
      uriList: "",
      text: "a line of a long log\n".repeat(3_000),
    });
    await expect(
      attached.getByRole("listitem").filter({ hasText: "pasted-text.txt" }),
    ).toContainText("61.5 KB", { timeout: 30_000 });
    await expect(attached.getByRole("listitem")).toHaveCount(2);
    await expect(box(page)).toHaveValue("");
    expect(realApp.problems).toEqual([]);
  },
);

/** Pastes a large picture into the message box; the browser makes it, so its reading takes a moment. */
const pastePicture = (page: Page): Promise<void> =>
  box(page).evaluate(async (area) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2_400;
    canvas.height = 1_600;
    const context = canvas.getContext("2d");
    const noise = context?.createImageData(canvas.width, canvas.height);
    if (context === null || noise === undefined) throw new Error("No canvas here");
    for (let at = 0; at < noise.data.length; at += 1) noise.data[at] = (at * 7919) % 251;
    context.putImageData(noise, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    if (blob === null) throw new Error("No picture made");
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob], "shot.jpg", { type: "image/jpeg" }));
    area.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });

realTest(
  "a pasted picture is still in the box after a reload, goes with Enter pressed at once, and is gone from the box then",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const page = await openApp(realApp, { uploads: false });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    const attached = page.getByRole("list", { name: "Attachments" });
    const sent = page.getByRole("list", { name: "Pictures sent with the message" });

    // Enter right after the paste, while the picture is still read.
    await box(page).fill("first look at this ");
    await pastePicture(page);
    await box(page).press("Enter");
    await expect(sent.getByRole("img")).toHaveCount(1, { timeout: 60_000 });
    await expect(box(page)).toHaveValue("");

    await box(page).fill("then at this ");
    await pastePicture(page);
    await expect(attached.getByRole("listitem")).toHaveCount(1, { timeout: 30_000 });
    // Kept a moment after the last change.
    await page.waitForTimeout(1_500);
    await page.reload();
    await expect(attached.getByRole("listitem")).toHaveCount(1, { timeout: 60_000 });
    await expect(box(page)).toHaveValue(/^then at this \[Image #1, 2400x1600\]/);
    await box(page).press("Enter");
    await expect(sent.getByRole("img")).toHaveCount(2, { timeout: 60_000 });
    await expect(attached).toHaveCount(0);
    await page.waitForTimeout(1_000);
    await page.reload();
    await expect(sent.getByRole("img")).toHaveCount(2, { timeout: 60_000 });
    await expect(attached).toHaveCount(0);
    expect(realApp.problems).toEqual([]);
  },
);

realTest(
  "a wide screenshot goes with the message as a light copy that looks the same",
  async ({ realApp }, testInfo) => {
    testInfo.setTimeout(240_000);
    const page = await openApp(realApp, { uploads: false });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

    // A model that reads pictures: omp drops them for one that does not.
    await page.getByRole("button", { name: /^Model: / }).click();
    await page.getByPlaceholder("Search models").fill("fake vision");
    await page
      .getByRole("group", { name: "fake", exact: true })
      .getByRole("option", { name: /^Fake Vision/ })
      .click();

    // Three fields of colour under a grain that a PNG cannot pack: about 3 MB.
    const fields = [
      [200, 40, 40],
      [40, 160, 60],
      [50, 70, 210],
    ] as const;
    const grain = (): number => anyByte() % 8;
    const wide = png(3200, 800, (x) => {
      const [red, green, blue] = fields[Math.floor((3 * x) / 3200)] ?? [0, 0, 0];
      return [red + grain(), green + grain(), blue + grain()];
    });
    expect(wide.length).toBeGreaterThan(2_000_000);
    await page
      .getByLabel("Files to attach")
      .setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: wide });
    // Its marker says the size it goes with.
    await expect(box(page)).toHaveValue("[Image #1, 2560x640] ", { timeout: 30_000 });
    const chip = page.getByRole("list", { name: "Attachments" }).locator("img");
    await expect(chip).toHaveAttribute("src", /^data:image\/webp;base64,/);
    const seen = await chip.evaluate(async (img) => {
      const picture = img as HTMLImageElement;
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const pen = canvas.getContext("2d");
      pen?.drawImage(picture, 0, 0);
      const at = (part: number) =>
        [
          ...(pen?.getImageData(Math.round(canvas.width * part), 320, 1, 1).data ?? []).slice(0, 3),
        ].map(Number);
      return { bytes: picture.src.length, fields: [at(1 / 6), at(1 / 2), at(5 / 6)] };
    });
    expect(seen.bytes).toBeLessThan(wide.length / 3);
    for (const [index, field] of fields.entries())
      for (const [part, colour] of field.entries())
        expect(Math.abs((seen.fields[index]?.[part] ?? 0) - colour - 4)).toBeLessThan(16);

    await box(page).press("Control+End");
    await box(page).pressSequentially("count_images here");
    await box(page).press("Enter");
    const transcript = page.getByRole("region", { name: "Transcript" });
    await expect(transcript.getByText("images: 1")).toBeVisible({ timeout: 90_000 });
    expect(realApp.problems).toEqual([]);
  },
);
