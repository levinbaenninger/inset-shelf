import { cn } from "@inset/ui/lib/utils";

import {
  QuickCaptureWindow,
  SectionHeader,
  ShelfPanel,
  ShelfRow,
  SourceLine,
} from "./app-ui";
import { DrawingTile } from "./drawing-tile";
import { Section, SectionIntro, Tile } from "./section";

const QUOTE =
  "Log every retry before you remove the flag, so the overlap shows up in CI.";

const KeyCap = ({ className }: { className?: string }) => (
  <span
    className={cn(
      "flex h-14 w-16 flex-col items-start justify-between rounded-[10px] bg-white px-2.5 py-2 font-mono text-[11px] text-neutral-500 shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_2px_0_1px_rgb(0_0_0/0.08),0_8px_16px_-6px_rgb(0_0_0/0.18)]",
      className
    )}
  >
    <span className="text-[17px] leading-none text-neutral-800">⇧</span>
    shift
  </span>
);

const SelectedText = () => (
  <>
    <div className="app-ui light shadow-card absolute top-6 left-5 w-[290px] rounded-xl bg-white p-4 sm:top-8 sm:left-8 sm:w-[330px]">
      <SourceLine service="claude" label="Claude · Upload test retries" />
      <p className="mt-3 text-[13px] leading-[1.6]">
        Retries make a flaky test pass, so the failure stays out of sight.{" "}
        <mark className="bg-selection text-inherit">{QUOTE}</mark> Then add a
        test that finishes two uploads in the same second.
      </p>
    </div>
    <div className="absolute bottom-6 left-8 hidden gap-2 sm:bottom-8 sm:left-12 sm:flex">
      <KeyCap className="motion-safe:animate-[press_2.4s_ease-in-out_infinite]" />
      <KeyCap className="motion-safe:animate-[press_2.4s_ease-in-out_0.3s_infinite]" />
    </div>
    <ShelfPanel className="absolute top-[168px] left-10 w-[300px] sm:top-[164px] sm:right-8 sm:left-auto">
      <div className="px-2 pb-2">
        <SectionHeader name="Upload bug" current />
        <ul>
          <ShelfRow
            item={{
              text: QUOTE,
              source: {
                service: "claude",
                label: "Claude · Upload test retries",
              },
              selected: true,
            }}
          />
        </ul>
      </div>
    </ShelfPanel>
  </>
);

// Quick Capture open on a new screenshot, with the picture waiting above the note.
const Screenshot = () => (
  <div className="absolute inset-0 flex items-center justify-center">
    <QuickCaptureWindow
      className="[zoom:0.85]"
      section="Sign-in"
      source={{ service: "link", label: "localhost:3000 · Sign in" }}
      picture
      note="The password field needs a show button"
    />
  </div>
);

const FileDrop = () => (
  <>
    <ShelfPanel className="ring-pin absolute top-14 left-[84px] w-[316px] ring-2 ring-inset sm:top-[68px] sm:right-10 sm:left-auto sm:w-[360px]">
      <div className="px-2 pb-2">
        <SectionHeader name="Office move" current />
        <ul className="flex flex-col gap-2">
          <ShelfRow
            item={{
              text: "Floor plan, level 3",
              file: "floor-plan-level-3.pdf",
              windows: 1,
            }}
          />
          <ShelfRow
            item={{
              text: "Book the movers for Monday",
              due: { label: "Tomorrow", tone: "plain" },
            }}
          />
        </ul>
      </div>
    </ShelfPanel>
    <div className="absolute top-[150px] left-[40px] flex flex-col items-center gap-1.5 motion-safe:animate-[drift_3.2s_ease-in-out_infinite] sm:top-[92px] sm:right-[396px] sm:left-auto">
      <span className="relative flex h-[68px] w-[54px] items-end justify-center rounded-[5px] bg-white pb-2 shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_10px_24px_-8px_rgb(0_0_0/0.3)]">
        <span className="absolute top-0 right-0 size-3.5 rounded-bl-[4px] bg-neutral-200" />
        <span className="rounded-[3px] bg-[#e5372b] px-1 py-0.5 font-mono text-[9px] font-semibold text-white">
          PDF
        </span>
        <span className="absolute -right-2.5 -bottom-2.5 flex size-5 items-center justify-center rounded-full bg-[#28c840] text-[13px] leading-none font-bold text-white shadow">
          +
        </span>
      </span>
      <span className="rounded-[4px] bg-[#0a64d6] px-1.5 py-0.5 text-[11px] font-medium text-white">
        movers-quote.pdf
      </span>
    </div>
  </>
);

export const Capture = () => (
  <Section id="capture" aria-labelledby="capture-h">
    <SectionIntro
      id="capture-h"
      eyebrow="How capture works"
      href="/docs/capture"
      title="Anything you find goes on the shelf."
      lead="Selected text, a screenshot, a sketch with pins or a file. Quick Capture asks for nothing beyond Save, and the rest can wait."
    />
    <div className="mt-14 grid gap-4 md:mt-16 lg:grid-cols-12">
      <Tile
        shrinkOnPhone
        className="lg:col-span-7"
        title="Selected text, with Shift twice"
        line="Select text in any app and tap Shift twice. Quick Capture opens with it and its app, window and page, and Return saves it."
      >
        <SelectedText />
      </Tile>
      <Tile
        shrinkOnPhone
        className="lg:col-span-5"
        title="Screenshots, with a note"
        line="Take one from Quick Capture, or turn on Show new screenshots and the ones you take open there, ready for a note."
      >
        <Screenshot />
      </Tile>
      <Tile
        shrinkOnPhone
        interactive
        className="lg:col-span-5"
        title="Sketches and numbered pins"
        line="Draw on any image, or drop numbered pins on what needs fixing. Label each pin in the details."
      >
        <DrawingTile />
      </Tile>
      <Tile
        shrinkOnPhone
        className="lg:col-span-7"
        title="Files, dropped or pasted"
        line="Drop files on the shelf or paste an image. Drag them out again into any app."
      >
        <FileDrop />
      </Tile>
    </div>
  </Section>
);
