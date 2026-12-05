import { rect } from "@shared/geometry";
import { describe, expect, it } from "vite-plus/test";

import { openShelfPlaceStore, readShelfPlace } from "./shelf-place-store";

/** What the next launch would read from `fs`. */
const reopened = async (fs: Parameters<typeof openShelfPlaceStore>[1]) => {
  const store = await openShelfPlaceStore("/data", fs);

  return store.initial;
};

const memoryFs = (initial: Record<string, string>) => {
  const files = new Map(Object.entries(initial));

  return {
    files,
    readFile: async (file: string): Promise<string> => {
      const text = files.get(file);

      if (text === undefined) {
        throw new Error("ENOENT");
      }

      return await Promise.resolve(text);
    },
    writeAtomic: async (file: string, data: string | Uint8Array) => {
      files.set(file, String(data));
      await Promise.resolve();
    },
  };
};

describe(openShelfPlaceStore, () => {
  it("docks as usual without a file", async () => {
    const store = await openShelfPlaceStore("/data", memoryFs({}));

    expect(store.initial).toBeNull();
  });

  it("keeps a dragged place for the next launch, and lets go of it", async () => {
    const fs = memoryFs({});
    const first = await openShelfPlaceStore("/data", fs);

    await first.save(rect(40.4, 60, 360, 600));

    await expect(reopened(fs)).resolves.toStrictEqual(rect(40, 60, 360, 600));

    await first.save(null);

    await expect(reopened(fs)).resolves.toBeNull();
  });

  it("ends with the last place when saves overlap", async () => {
    const fs = memoryFs({});
    const store = await openShelfPlaceStore("/data", fs);

    await Promise.all([
      store.save(rect(1, 2, 360, 600)),
      store.save(rect(300, 400, 360, 600)),
    ]);

    await expect(reopened(fs)).resolves.toStrictEqual(rect(300, 400, 360, 600));
  });
});

describe("a quit after Snap Back", () => {
  it("waits for the place to be let go of on disk", async () => {
    const fs = memoryFs({});
    const store = await openShelfPlaceStore("/data", fs);

    void store.save(rect(40, 60, 360, 600));
    void store.save(null);
    await store.settled();

    await expect(reopened(fs)).resolves.toBeNull();
  });
});

describe(readShelfPlace, () => {
  it.each([
    ["damaged JSON", "{"],
    ["another shape", '{"bounds":{"x":"a"}}'],
    ["no size", '{"bounds":{"x":1,"y":2,"width":0,"height":600}}'],
  ])("docks as usual for %s", (_case, raw) => {
    expect(readShelfPlace(raw)).toBeNull();
  });
});
