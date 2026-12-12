import { QuickCaptureWindow } from "./app-ui";
import { Section, SectionIntro } from "./section";

const POINTS = [
  {
    title: "It knows where you were",
    line: "Shift twice opens it with your selection and the app, window, page or code file in front. Leave out the source or the quote with one click.",
  },
  {
    title: "Pictures go in the same note",
    line: "Take a screenshot, paste an image or start a drawing. It waits as a thumbnail above your words; click it to draw on it or drop numbered pins.",
  },
  {
    title: "Details only when you want them",
    line: "The row beside Save adds a description, next steps, a due date, windows or files. Type # to pick the section.",
  },
  {
    title: "Return saves, Esc leaves",
    line: "Or give Write a note on the last capture a key: Shift twice then saves at once, and you write the note only when you want to.",
  },
];

const LABEL =
  "Quick Capture: the Sign-in section at the top, a quoted line of code with its source file, a screenshot of a sign-in form with the note The button label gets cut off on small screens, a description that reads Check it at 320 px wide too, and the row of buttons beside Save.";

export const QuickCapture = () => (
  <Section id="quick-capture" aria-labelledby="quick-capture-h">
    <SectionIntro
      id="quick-capture-h"
      eyebrow="Quick Capture"
      href="/docs/capture"
      title="One small window for the thought and what goes with it."
      lead="Quick Capture opens where you are, keeps what you selected and where it came from, and puts it on the shelf when you press Return."
    />
    <div className="mt-14 grid items-center gap-10 md:mt-16 lg:grid-cols-12 lg:gap-8">
      <figure className="bg-tile flex items-center justify-center overflow-hidden rounded-[24px] py-10 sm:h-[440px] sm:py-0 lg:col-span-7">
        <figcaption className="sr-only">{LABEL}</figcaption>
        <div aria-hidden="true" className="max-sm:[zoom:0.68]">
          <QuickCaptureWindow
            section="Sign-in"
            quote='<Button size="sm" className="w-full">Continue with email</Button>'
            source={{
              service: "link",
              label: "localhost:3000 · web — sign-in.tsx",
            }}
            picture
            note="The button label gets cut off on small screens"
            description="Check it at 320 px wide too"
          />
        </div>
      </figure>
      <ul className="grid gap-7 lg:col-span-5">
        {POINTS.map((point) => (
          <li key={point.title}>
            <h3 className="text-[19px] leading-snug font-medium tracking-[-0.022em]">
              {point.title}
            </h3>
            <p className="text-muted-foreground mt-1.5 max-w-[46ch] text-[15px] leading-6">
              {point.line}
            </p>
          </li>
        ))}
      </ul>
    </div>
  </Section>
);
