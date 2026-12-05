import type { ChangelogView } from "@shared/contracts";
import { useEffect, useState } from "react";

import { changelogBridge } from "@/shared/bridge";
import { WindowHeader, WindowTitle } from "@/shared/window-header";
import { ReleaseChanges } from "@/tutorial/release-changes";

const api = changelogBridge();

const Releases = ({ view }: { readonly view: ChangelogView }) =>
  view.releases.length === 0 ? (
    <p className="text-muted-foreground p-6 text-center text-xs">
      No release notes yet.
    </p>
  ) : (
    <ol className="mx-auto flex max-w-xl flex-col px-5 py-2">
      {view.releases.map((release) => (
        <li
          className="border-foreground/10 border-b py-4 last:border-b-0"
          key={release.version}
        >
          <section aria-label={`Version ${release.version}`}>
            <h2 className="mb-2.5 flex items-baseline gap-2 text-sm font-medium tabular-nums">
              <span>Version {release.version}</span>
              {release.version === view.current ? (
                <span className="bg-foreground/5 text-muted-foreground rounded-sm px-1.5 py-px text-xs font-normal">
                  Installed
                </span>
              ) : null}
            </h2>
            <ReleaseChanges changes={release.changes} fullText />
          </section>
        </li>
      ))}
    </ol>
  );

/**
 * The Changelog window: every release up to the installed one, newest first,
 * each with what's new and improved first and its fixes and security changes
 * under them, quieter. Escape closes it, as ⌘W does.
 */
export const ChangelogApp = () => {
  const [view, setView] = useState<ChangelogView | null>(null);

  useEffect(() => {
    let live = true;

    void (async () => {
      const first = await api.getView();

      if (live) {
        setView(first);
      }
    })();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        api.close();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      live = false;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <div className="bg-background text-foreground flex h-svh flex-col">
      <WindowHeader>
        <WindowTitle>Changelog</WindowTitle>
      </WindowHeader>
      <main className="min-h-0 flex-1 overflow-y-auto">
        {view === null ? null : <Releases view={view} />}
      </main>
    </div>
  );
};
