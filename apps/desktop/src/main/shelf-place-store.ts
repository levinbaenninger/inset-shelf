import path from "node:path";

import { rect } from "@shared/geometry";
import type { Rect } from "@shared/geometry";
import { z } from "zod";

import type { StoreFs } from "./shelf-store";

const PlaceSchema = z.object({
  /** Where the user left the shelf they dragged; null while it docks beside the window in front. */
  bounds: z
    .object({
      height: z.number().int().positive(),
      width: z.number().int().positive(),
      x: z.number().int(),
      y: z.number().int(),
    })
    .nullable(),
});

/** The place in the file; a missing or damaged file means the shelf docks as usual. */
export const readShelfPlace = (raw: string | null): Rect<"screen"> | null => {
  if (raw === null) {
    return null;
  }

  try {
    const parsed = PlaceSchema.safeParse(JSON.parse(raw));
    const bounds = parsed.success ? parsed.data.bounds : null;

    return bounds === null
      ? null
      : rect(bounds.x, bounds.y, bounds.width, bounds.height);
  } catch {
    return null;
  }
};

export interface ShelfPlaceStore {
  /** Where the shelf was left when the app last ran, or null. */
  readonly initial: Rect<"screen"> | null;
  /** Keeps the shelf's place for the next launch; null lets go of it. A failed write keeps it for this run only. */
  readonly save: (place: Rect<"screen"> | null) => Promise<void>;
  /** Resolves once every save begun has reached the disk or failed: a quit waits for it. */
  readonly settled: () => Promise<void>;
}

/** Where the user dragged the shelf, kept in shelf-place.json beside the shelf so it opens there after a restart. */
export const openShelfPlaceStore = async (
  dataDir: string,
  fs: Pick<StoreFs, "readFile" | "writeAtomic">
): Promise<ShelfPlaceStore> => {
  const file = path.join(dataDir, "shelf-place.json");

  const initial = readShelfPlace(
    await fs.readFile(file).catch((): null => null)
  );

  // Writes run one after another, so the file always ends with the last place.
  let queue: Promise<unknown> = Promise.resolve();

  return {
    initial,
    save: async (place) => {
      const bounds =
        place === null
          ? null
          : {
              height: Math.round(place.height),
              width: Math.round(place.width),
              x: Math.round(place.x),
              y: Math.round(place.y),
            };

      const text = `${JSON.stringify({ bounds }, null, 2)}\n`;
      const before = queue;

      const write = (async () => {
        await before;
        await fs.writeAtomic(file, text);
      })();

      queue = write.catch((): void => undefined);
      await write;
    },
    settled: async () => {
      await queue;
    },
  };
};
