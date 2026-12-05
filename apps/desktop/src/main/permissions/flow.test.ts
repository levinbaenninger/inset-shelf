import { setTimeout as sleep } from "node:timers/promises";

import type { OnboardingStep, PermissionId } from "@shared/onboarding";
import { describe, expect, it } from "vite-plus/test";

import {
  ACCESS,
  decideLaunch,
  DONE,
  flowSteps,
  nextStep,
  plannedSteps,
  previousStep,
  record,
  rowState,
  WELCOME,
} from "./flow";
import type { FlowConfig } from "./flow";
import { createOnboardingStore } from "./store";

const SHELF: FlowConfig = {
  appSteps: [],
  permissions: ["accessibility", "screen"],
};

/** An app that asks for Screen Recording only. */
const SCREEN_ONLY: FlowConfig = { appSteps: [], permissions: ["screen"] };

/** An app with a page of its own after Allow access. */
const KEYS: OnboardingStep = { id: "keys", kind: "app" };
const WITH_KEYS: FlowConfig = { ...SHELF, appSteps: ["keys"] };

const grantedOnly =
  (...ids: PermissionId[]) =>
  (id: PermissionId): boolean =>
    ids.includes(id);

const launch = (
  input: Partial<Parameters<typeof decideLaunch>[0]>
): ReturnType<typeof decideLaunch> =>
  decideLaunch({
    config: SHELF,
    granted: grantedOnly(),
    mac: true,
    outsideMac: false,
    ranBefore: false,
    saved: null,
    ...input,
  });

const memory = (initial?: string) => {
  let text = initial;

  return {
    readFile: async () => {
      if (text === undefined) {
        throw Object.assign(new Error("ENOENT: no such file or directory"), {
          code: "ENOENT",
        });
      }

      return await Promise.resolve(text);
    },
    text: () => text,
    writeAtomic: async (_file: string, data: string) => {
      text = data;
      await Promise.resolve();
    },
  };
};

describe(flowSteps, () => {
  it("is Welcome, Allow access and Done, with one page for every permission", () => {
    expect(flowSteps(SHELF)).toStrictEqual([WELCOME, ACCESS, DONE]);
    expect(flowSteps(SCREEN_ONLY)).toStrictEqual([WELCOME, ACCESS, DONE]);
    expect(flowSteps({ appSteps: [], permissions: [] })).toStrictEqual([
      WELCOME,
      DONE,
    ]);
  });

  it("puts the app's own pages after Allow access, before Done", () => {
    expect(flowSteps(WITH_KEYS)).toStrictEqual([WELCOME, ACCESS, KEYS, DONE]);
    expect(flowSteps({ appSteps: ["keys"], permissions: [] })).toStrictEqual([
      WELCOME,
      KEYS,
      DONE,
    ]);
    expect(
      plannedSteps(WITH_KEYS, WELCOME, grantedOnly("accessibility", "screen"))
    ).toStrictEqual([WELCOME, KEYS, DONE]);
  });
});

describe(plannedSteps, () => {
  it("leaves out Allow access when nothing is missing, unless the run opens on it", () => {
    expect(plannedSteps(SHELF, WELCOME, grantedOnly())).toStrictEqual([
      WELCOME,
      ACCESS,
      DONE,
    ]);
    expect(
      plannedSteps(SHELF, WELCOME, grantedOnly("accessibility", "screen"))
    ).toStrictEqual([WELCOME, DONE]);
    expect(
      plannedSteps(SHELF, ACCESS, grantedOnly("accessibility", "screen"))
    ).toStrictEqual([WELCOME, ACCESS, DONE]);
  });
});

describe(nextStep, () => {
  it("goes through the run's pages and ends at Done", () => {
    const run = [WELCOME, ACCESS, DONE];

    expect(nextStep(run, WELCOME)).toStrictEqual(ACCESS);
    expect(nextStep(run, ACCESS)).toStrictEqual(DONE);
    expect(nextStep(run, DONE)).toStrictEqual(DONE);
    expect(nextStep([WELCOME, DONE], WELCOME)).toStrictEqual(DONE);
  });
});

describe(previousStep, () => {
  it("goes back through the run's pages to Welcome", () => {
    const run = [WELCOME, ACCESS, DONE];

    expect(previousStep(run, DONE)).toStrictEqual(ACCESS);
    expect(previousStep(run, ACCESS)).toStrictEqual(WELCOME);
    expect(previousStep(run, WELCOME)).toStrictEqual(WELCOME);
    expect(previousStep([WELCOME, DONE], DONE)).toStrictEqual(WELCOME);
  });
});

describe(decideLaunch, () => {
  it("shows Welcome on the first run and remembers it is under way", () => {
    expect(launch({})).toStrictEqual({
      advance: false,
      kind: "show",
      step: WELCOME,
      write: record("active", WELCOME),
    });
  });

  it.each([
    { mac: true, outsideMac: false },
    { mac: false, outsideMac: false },
    { mac: false, outsideMac: true },
  ])(
    "leaves a record it can't read as it is, and shows nothing: %j",
    (where) => {
      expect(
        launch({ ...where, ranBefore: true, saved: "unreadable" })
      ).toStrictEqual({ kind: "none", write: null });
    }
  );

  it("does nothing on Windows but set the first-run flag", () => {
    expect(launch({ mac: false })).toStrictEqual({
      kind: "none",
      write: record("finished", DONE),
    });
    expect(
      launch({ mac: false, saved: record("finished", DONE) })
    ).toStrictEqual({ kind: "none", write: null });
  });

  it("shows Welcome on a first run outside macOS when the app asks for it, with nothing to allow", () => {
    const windows = {
      config: { appSteps: [], permissions: [] },
      mac: false,
      outsideMac: true,
    };

    expect(launch(windows)).toStrictEqual({
      advance: false,
      kind: "show",
      step: WELCOME,
      write: record("active", WELCOME),
    });
    expect(launch({ ...windows, ranBefore: true })).toStrictEqual({
      kind: "none",
      write: record("finished", DONE),
    });
    expect(
      launch({ ...windows, saved: record("finished", DONE) })
    ).toStrictEqual({ kind: "none", write: null });
    expect(
      launch({ ...windows, saved: record("active", ACCESS) })
    ).toStrictEqual({
      advance: false,
      kind: "show",
      step: WELCOME,
      write: record("active", WELCOME),
    });
  });

  it("marks an install from before the flow as done without showing it", () => {
    expect(launch({ ranBefore: true })).toStrictEqual({
      kind: "none",
      write: record("finished", DONE),
    });
  });

  it("never shows by itself again once finished or skipped", () => {
    for (const status of ["finished", "skipped"] as const) {
      expect(launch({ saved: record(status, DONE) })).toStrictEqual({
        kind: "none",
        write: null,
      });
    }
  });

  it("goes on where a quit left it", () => {
    expect(launch({ saved: record("active", ACCESS) })).toStrictEqual({
      advance: false,
      kind: "show",
      step: ACCESS,
      write: null,
    });
  });

  it("lands on Allow access after the reopen, and moves on once every permission is granted", () => {
    expect(
      launch({
        granted: grantedOnly("accessibility", "screen"),
        saved: record("active", ACCESS),
      })
    ).toMatchObject({ advance: true, kind: "show", step: ACCESS });
    expect(
      launch({
        granted: grantedOnly("screen"),
        saved: record("active", ACCESS),
      })
    ).toMatchObject({ advance: false, kind: "show", step: ACCESS });
  });

  it("goes on at the app's page it was left on, and leaves a page this build doesn't have as it is", () => {
    expect(
      launch({ config: WITH_KEYS, saved: record("active", KEYS) })
    ).toStrictEqual({ advance: false, kind: "show", step: KEYS, write: null });
    expect(
      launch({
        config: WITH_KEYS,
        saved: record("active", { id: "gone", kind: "app" }),
      })
    ).toStrictEqual({ kind: "none", write: null });
  });

  it("starts over at Welcome when the saved page isn't part of this flow", () => {
    expect(
      decideLaunch({
        config: { appSteps: [], permissions: [] },
        granted: grantedOnly(),
        mac: true,
        outsideMac: false,
        ranBefore: false,
        saved: record("active", ACCESS),
      })
    ).toMatchObject({ kind: "show", step: WELCOME });
  });
});

describe(rowState, () => {
  it("goes Allow, Waiting…, Allowed for a permission seen live", () => {
    const base = {
      asked: false,
      granted: false,
      live: true,
      relaunching: false,
    };

    expect(rowState(base)).toBe("allow");
    expect(rowState({ ...base, asked: true })).toBe("waiting");
    expect(rowState({ ...base, asked: true, granted: true })).toBe("allowed");
  });

  it("offers Reopen to finish for one seen only after a restart", () => {
    const base = {
      asked: true,
      granted: false,
      live: false,
      relaunching: false,
    };

    expect(rowState(base)).toBe("reopen");
    expect(rowState({ ...base, relaunching: true })).toBe("reopening");
    expect(rowState({ ...base, granted: true })).toBe("allowed");
  });
});

/** A disk whose first write is slow, and may fail: an unordered second write would land first and be overwritten. */
const slowFirstWrite = (failFirst = false) => {
  let text = "";
  let calls = 0;
  let writing = 0;
  let most = 0;

  return {
    fs: {
      readFile: async () => await Promise.resolve(text),
      writeAtomic: async (_file: string, data: string) => {
        calls += 1;

        const call = calls;

        writing += 1;
        most = Math.max(most, writing);
        await sleep(call === 1 ? 30 : 1);
        writing -= 1;

        if (call === 1 && failFirst) {
          throw new Error("EPERM: operation not permitted, rename");
        }

        text = data;
      },
    },
    most: () => most,
  };
};

describe(createOnboardingStore, () => {
  it("writes one record at a time, in order, so the newest is the one kept", async () => {
    const disk = slowFirstWrite();
    const store = createOnboardingStore("/f", disk.fs);

    await Promise.all([
      store.write(record("active", WELCOME)),
      store.write(record("active", ACCESS)),
    ]);

    expect({ most: disk.most(), saved: await store.read() }).toStrictEqual({
      most: 1,
      saved: record("active", ACCESS),
    });
  });

  it("still writes the next record after one fails, and says so to the caller of the failed one", async () => {
    const disk = slowFirstWrite(true);
    const store = createOnboardingStore("/f", disk.fs);

    const results = await Promise.allSettled([
      store.write(record("active", WELCOME)),
      store.write(record("active", ACCESS)),
    ]);

    expect({
      saved: await store.read(),
      statuses: results.map((result) => result.status),
    }).toStrictEqual({
      saved: record("active", ACCESS),
      statuses: ["rejected", "fulfilled"],
    });
  });

  it("writes the record and reads it back", async () => {
    const fs = memory();
    const store = createOnboardingStore("/data/onboarding.json", fs);
    const saved = record("active", ACCESS);

    await store.write(saved);

    await expect(store.read()).resolves.toStrictEqual(saved);
  });

  it("reads a missing file as no record", async () => {
    await expect(
      createOnboardingStore("/f", memory()).read()
    ).resolves.toBeNull();
  });

  it.each([
    ["damaged", "{nope"],
    ["of an unknown status", '{"status":"lost","version":2}'],
    [
      "from a newer build, on a kind of page this one doesn't have",
      '{"status":"active","step":{"kind":"quiz"},"version":2}',
    ],
  ])("reads a file that is %s as unreadable", async (_why, text) => {
    await expect(
      createOnboardingStore("/f", memory(text)).read()
    ).resolves.toBe("unreadable");
  });

  it("reads a file it isn't allowed to open as unreadable", async () => {
    const store = createOnboardingStore("/f", {
      readFile: async () => {
        await Promise.reject(
          Object.assign(new Error("EACCES: permission denied"), {
            code: "EACCES",
          })
        );

        return "";
      },
      writeAtomic: async () => {
        await Promise.resolve();
      },
    });

    await expect(store.read()).resolves.toBe("unreadable");
  });

  it("reads a record from before the flow became three pages as no record", async () => {
    await expect(
      createOnboardingStore(
        "/f",
        memory('{"status":"active","step":{"kind":"tour"},"version":1}')
      ).read()
    ).resolves.toBeNull();
  });
});
