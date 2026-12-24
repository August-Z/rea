import { describe, expect, it } from "vitest";

import { ANDROID_SUPER_INVENTORY_SCOPE } from "../domain/firmware/androidSuperImage.js";
import { androidSuperFixture } from "../../tests/fixtures/androidSuperImage.js";
import { inventoryArtifact } from "../../tests/fixtures/artifactInventory.js";
import { createTestTempFile } from "../../tests/fixtures/temporaryDirectory.js";

const inventory = async (bytes: Buffer) =>
  inventoryArtifact(
    await createTestTempFile("rea-android-super-tail-", "super.img", bytes),
  );

const partitionRows = (graph: Awaited<ReturnType<typeof inventory>>) =>
  graph.occurrences
    .filter((row) => row.logical_path !== "")
    .map(({ logical_path, source_location, format_metadata }) => ({
      logical_path,
      source_location,
      format_metadata,
    }));

describe("Android super bytes outside the parsed structures", () => {
  it.each([
    ["raw", 65536],
    ["split", 40960],
  ] as const)(
    "reports bytes after a %s image's %i-byte device as unknown coverage",
    async (layout, deviceBytes) => {
      const original = androidSuperFixture(layout);
      expect(original.length).toBe(deviceBytes);
      const control = await inventory(original);
      expect(control.coverage.status).toBe("complete");
      expect(control.limitations).toEqual([ANDROID_SUPER_INVENTORY_SCOPE]);

      for (const tail of [Buffer.alloc(16, 0x5a), Buffer.alloc(16)]) {
        const graph = await inventory(Buffer.concat([original, tail]));
        expect(graph.manifest.root_format).toBe("android-super-image");
        expect(partitionRows(graph)).toEqual(partitionRows(control));
        expect(graph.coverage.status).toBe("unknown");
        expect(graph.limitations).toEqual([
          ANDROID_SUPER_INVENTORY_SCOPE,
          `16 byte(s) follow the ${String(deviceBytes)}-byte Android super block device declared by the metadata, the first at offset ${String(deviceBytes)}, and were not examined.`,
        ]);
      }
    },
  );

  it("reports bytes after a template image's metadata as unknown coverage", async () => {
    const original = androidSuperFixture("template");
    expect(original.length).toBe(4640);
    const control = await inventory(original);
    expect(control.coverage.status).toBe("complete");
    expect(control.limitations).toEqual([ANDROID_SUPER_INVENTORY_SCOPE]);

    for (const tail of [Buffer.alloc(16, 0x5a), Buffer.alloc(16)]) {
      const graph = await inventory(Buffer.concat([original, tail]));
      expect(graph.manifest.root_format).toBe("android-super-image");
      expect(partitionRows(graph)).toEqual(partitionRows(control));
      expect(graph.coverage.status).toBe("unknown");
      expect(graph.limitations).toEqual([
        ANDROID_SUPER_INVENTORY_SCOPE,
        "16 byte(s) follow the 4640-byte Android super template metadata, the first at offset 4640, and were not examined.",
      ]);
    }
  });

  it.each([
    {
      layout: "template",
      at: [52 + 7, 4000],
      prepare: () => undefined,
      expected: [
        "2 nonzero byte(s) lie in the Android super geometry block padding at offsets 52-4095, which Android writes as zeros, the first at offset 59, and were not examined.",
      ],
    },
    {
      layout: "raw",
      at: [0, 4095, 4096 + 52],
      prepare: () => undefined,
      expected: [
        "1 nonzero byte(s) lie in the Android super geometry block padding at offsets 4148-8191, which Android writes as zeros, the first at offset 4148, and were not examined.",
        "2 nonzero byte(s) lie in the Android super reserved area at offsets 0-4095, which Android writes as zeros, the first at offset 0, and were not examined.",
      ],
    },
    {
      layout: "raw",
      at: [8192 + 100],
      prepare: (bytes: Buffer) => bytes.fill(0, 4096, 4100),
      expected: [
        "1 nonzero byte(s) lie in the Android super geometry block padding at offsets 8244-12287, which Android writes as zeros, the first at offset 8292, and were not examined.",
        "Used backup Android super geometry after Invalid Android super geometry magic or structure size.",
      ],
    },
  ] as const)(
    "reports nonzero $layout bytes that Android writes as zeros at $at",
    async ({ layout, at, prepare, expected }) => {
      const original = androidSuperFixture(layout);
      prepare(original);
      const control = await inventory(original);
      expect(control.coverage.status).toBe("complete");
      const bytes = Buffer.from(original);
      for (const offset of at) bytes[offset] = 0x5a;
      const graph = await inventory(bytes);
      expect(partitionRows(graph)).toEqual(partitionRows(control));
      expect(graph.coverage.status).toBe("unknown");
      expect(graph.limitations).toEqual([
        ANDROID_SUPER_INVENTORY_SCOPE,
        ...expected,
      ]);
    },
  );
});
