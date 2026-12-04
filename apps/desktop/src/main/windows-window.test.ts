import { describe, expect, it } from "vite-plus/test";

import {
  activePage,
  barForm,
  commandLineArgs,
  commandLineDocument,
  isBrowserApp,
  matchingWindow,
  originFrom,
  reportedFile,
  reportedPage,
  titleShowsName,
} from "./windows-window";

describe(isBrowserApp, () => {
  it("knows browsers by their executable, in any case", () => {
    expect(
      isBrowserApp("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")
    ).toBeTruthy();
    expect(
      isBrowserApp("C:\\Program Files\\Mozilla Firefox\\FIREFOX.EXE")
    ).toBeTruthy();
    expect(isBrowserApp("C:\\Windows\\notepad.exe")).toBeFalsy();
    expect(isBrowserApp(null)).toBeFalsy();
  });
});

describe(reportedPage, () => {
  it("keeps an address with its own scheme, http or https", () => {
    expect(reportedPage("http://localhost:3000/a")).toBe(
      "http://localhost:3000/a"
    );
    expect(reportedPage("https://github.com/levinbaenninger")).toBe(
      "https://github.com/levinbaenninger"
    );
  });

  it("drops an address whose scheme Chromium left out, since http and https look alike", () => {
    expect(reportedPage("localhost:3000")).toBeNull();
    expect(reportedPage("github.com/levinbaenninger")).toBeNull();
  });

  it("drops a search and other schemes", () => {
    expect(reportedPage("how to link windows")).toBeNull();
    expect(reportedPage("about:blank")).toBeNull();
    expect(reportedPage("file:///C:/x.pdf")).toBeNull();
    expect(reportedPage("")).toBeNull();
  });
});

describe(reportedFile, () => {
  it("reads a local file a browser shows", () => {
    expect(reportedFile("file:///C:/Users/Anna/My%20plan.pdf")).toBe(
      "C:\\Users\\Anna\\My plan.pdf"
    );
  });

  it("drops a page and a network share", () => {
    expect(reportedFile("https://example.com/a.pdf")).toBeNull();
    expect(reportedFile("file://server/share/a.pdf")).toBeNull();
  });
});

const exists = async (): Promise<boolean> => await Promise.resolve(true);

describe(activePage, () => {
  const split = ["https://a.example/one", "https://www.b.example/two/"];

  it("takes a window's one page", () => {
    expect(activePage(["https://a.example/"], "")).toBe("https://a.example/");
  });

  it("takes the split pane the address bar names", () => {
    expect(activePage(split, "b.example/two/")).toBe(
      "https://www.b.example/two/"
    );
    expect(activePage(split, "a.example/one")).toBe("https://a.example/one");
  });

  it("matches the decoded address and the drive path Chromium shows", () => {
    const wiki = "https://fr.wikipedia.org/wiki/Caf%C3%A9";
    const pdf = "file:///C:/Docs/plan.pdf";

    expect(activePage([wiki, pdf], "fr.wikipedia.org/wiki/Café")).toBe(wiki);
    expect(activePage([wiki, pdf], "C:/Docs/plan.pdf")).toBe(pdf);
  });

  it("keeps a path's trailing slash and its query apart", () => {
    expect(barForm("https://a.example/")).toBe("a.example");
    expect(barForm("https://a.example/docs/")).toBe("a.example/docs/");
    expect(
      activePage(
        ["https://a.example/?q=1", "https://a.example/?q=2"],
        "a.example/?q=2"
      )
    ).toBe("https://a.example/?q=2");
  });

  it("takes neither pane where the address bar names neither", () => {
    expect(activePage(split, "")).toBeNull();
    expect(activePage(split, "c.example")).toBeNull();
  });
});

describe(originFrom, () => {
  it("takes the page's own address before the address bar", async () => {
    await expect(
      originFrom(
        {
          bar: "localhost:3000",
          commandLine: "chrome.exe",
          pages: ["http://localhost:3000/"],
        },
        "App",
        true,
        exists
      )
    ).resolves.toStrictEqual({ document: null, url: "http://localhost:3000/" });
  });

  it("keeps a PDF the browser shows as the window's file", async () => {
    await expect(
      originFrom(
        {
          bar: "",
          commandLine: '"C:\\Apps\\chrome.exe" --profile-directory=Default',
          pages: ["file:///C:/Docs/plan.pdf"],
        },
        "plan.pdf",
        true,
        exists
      )
    ).resolves.toStrictEqual({ document: "C:\\Docs\\plan.pdf", url: null });
  });

  it("keeps a PDF the page shows over an address being typed", async () => {
    await expect(
      originFrom(
        {
          bar: "https://example.com/",
          commandLine: "chrome.exe",
          pages: ["file:///C:/Docs/plan.pdf"],
        },
        "plan.pdf",
        true,
        exists
      )
    ).resolves.toStrictEqual({ document: "C:\\Docs\\plan.pdf", url: null });
  });

  it("falls back to the address bar only where no page was read", async () => {
    await expect(
      originFrom(
        { bar: "https://example.com/a", commandLine: "chrome.exe", pages: [] },
        "A",
        true,
        exists
      )
    ).resolves.toStrictEqual({ document: null, url: "https://example.com/a" });
  });

  it("reads no page from an app that isn't a browser", async () => {
    await expect(
      originFrom(
        { bar: "https://example.com/", commandLine: "app.exe", pages: [] },
        "App",
        false,
        exists
      )
    ).resolves.toStrictEqual({ document: null, url: null });
  });
});

describe(commandLineArgs, () => {
  it("splits on spaces outside quotes", () => {
    expect(
      commandLineArgs(
        '"C:\\Windows\\notepad.exe"  "C:\\Users\\Anna\\My notes.txt" /A'
      )
    ).toStrictEqual([
      "C:\\Windows\\notepad.exe",
      "C:\\Users\\Anna\\My notes.txt",
      "/A",
    ]);
  });
});

describe(titleShowsName, () => {
  it("finds a whole name, not the end of a longer one", () => {
    expect(titleShowsName("test-plan.txt - Editor", "plan.txt")).toBeFalsy();
    expect(
      titleShowsName("test-plan.txt - Editor", "test-plan.txt")
    ).toBeTruthy();
    expect(titleShowsName("*plan.txt - Notepad", "plan.txt")).toBeTruthy();
  });
});

describe(commandLineDocument, () => {
  it("takes the file the title names", async () => {
    await expect(
      commandLineDocument(
        '"C:\\Windows\\notepad.exe" "C:\\Users\\Anna\\plan.txt"',
        "plan.txt - Notepad",
        exists
      )
    ).resolves.toBe("C:\\Users\\Anna\\plan.txt");
  });

  it("ignores a file the title doesn't name, an option and the app itself", async () => {
    await expect(
      commandLineDocument(
        '"C:\\Apps\\editor.exe" --log C:\\Temp\\log.txt',
        "Untitled - Editor",
        exists
      )
    ).resolves.toBeNull();
    await expect(
      commandLineDocument('"C:\\Apps\\editor.exe"', "editor.exe", exists)
    ).resolves.toBeNull();
  });

  it("takes no file where two arguments fit", async () => {
    await expect(
      commandLineDocument(
        'editor.exe "C:\\a\\plan.txt" "D:\\b\\plan.txt"',
        "plan.txt - Editor",
        exists
      )
    ).resolves.toBeNull();
  });

  it("ignores a network share and a path that is no file", async () => {
    await expect(
      commandLineDocument(
        'app.exe "\\\\server\\share\\plan.txt"',
        "plan.txt",
        exists
      )
    ).resolves.toBeNull();
    await expect(
      commandLineDocument(
        'app.exe "C:\\plan.txt"',
        "plan.txt",
        async () => await Promise.resolve(false)
      )
    ).resolves.toBeNull();
  });
});

describe(matchingWindow, () => {
  const listed = [
    {
      id: 1,
      owner: { name: "Notepad", path: "C:\\Windows\\notepad.exe" },
      title: "a.txt - Notepad",
    },
    {
      id: 2,
      owner: { name: "Notepad", path: "C:\\Windows\\notepad.exe" },
      title: "plan.txt - Notepad",
    },
  ];

  it("finds the same app's window with the same title", () => {
    expect(
      matchingWindow(listed, {
        app: "Notepad",
        appPath: "c:\\windows\\NOTEPAD.EXE",
        title: "plan.txt - Notepad",
      })?.id
    ).toBe(2);
  });

  it("matches by name when the app's file wasn't read", () => {
    expect(
      matchingWindow(listed, {
        app: "Notepad",
        appPath: null,
        title: "a.txt - Notepad",
      })?.id
    ).toBe(1);
  });

  it("finds nothing where two windows look alike", () => {
    expect(
      matchingWindow(
        [
          ...listed,
          {
            id: 3,
            owner: { name: "Notepad", path: "C:\\Windows\\notepad.exe" },
            title: "plan.txt - Notepad",
          },
        ],
        {
          app: "Notepad",
          appPath: "C:\\Windows\\notepad.exe",
          title: "plan.txt - Notepad",
        }
      )
    ).toBeNull();
  });

  it("finds nothing once the window is closed or retitled", () => {
    expect(
      matchingWindow(listed, {
        app: "Notepad",
        appPath: "C:\\Windows\\notepad.exe",
        title: "old.txt - Notepad",
      })
    ).toBeNull();
    expect(
      matchingWindow(listed, { app: "Notepad", appPath: null, title: null })
    ).toBeNull();
  });
});
