import { describe, expect, test } from "bun:test";
import { JobListSchema } from "../src/chat-host/jobs";

describe("JobListSchema", () => {
  test("a kept list with an extension's job shows again after a reload (omp 19.4.9)", () => {
    const kept = {
      running: [
        {
          id: "index-1",
          type: "extension",
          status: "running",
          label: "Indexing the repository",
          startTime: 1_796_880_000_000,
          own: true,
        },
      ],
      recent: [],
    };
    expect(JobListSchema.safeParse(kept).success).toBe(true);
  });
});
