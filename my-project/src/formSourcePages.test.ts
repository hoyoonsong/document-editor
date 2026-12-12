import { describe, expect, it } from "vitest";
import {
  docTabFromWorkspace,
  formSourceDisplay,
  mergeTabSourceUrls,
  tabSourceUrl,
} from "./formSourcePages";

describe("tabSourceUrl", () => {
  it("keeps a form URL and drops this app's document route", () => {
    expect(
      tabSourceUrl("https://docs.google.com/forms/d/e/abc/viewform"),
    ).toBe("https://docs.google.com/forms/d/e/abc/viewform");
    expect(
      tabSourceUrl(
        "http://localhost:5176/document/6fd325e9-dbd0-4bc5-9666-3392485190c4",
      ),
    ).toBeUndefined();
  });
});

describe("mergeTabSourceUrls", () => {
  it("fills a missing source URL without replacing one already stored", () => {
    const merged = mergeTabSourceUrls(
      [
        { id: "fp-1", label: "Les Misérables" },
        {
          id: "fp-2",
          label: "Other",
          sourceUrl: "https://docs.google.com/forms/d/e/kept/viewform",
        },
      ],
      [
        {
          id: "fp-1",
          label: "ignored",
          sourceUrl: "https://docs.google.com/forms/d/e/abc/viewform",
        },
        {
          id: "fp-2",
          label: "ignored",
          sourceUrl: "https://docs.google.com/forms/d/e/other/viewform",
        },
      ],
    );
    expect(merged[0]?.sourceUrl).toBe(
      "https://docs.google.com/forms/d/e/abc/viewform",
    );
    expect(merged[1]?.sourceUrl).toBe(
      "https://docs.google.com/forms/d/e/kept/viewform",
    );
  });
});

describe("formSourceDisplay", () => {
  it("uses the form title, and the host when the title is generic", () => {
    expect(
      formSourceDisplay(
        "Les Misérables Staff Application",
        "https://docs.google.com/forms/d/e/abc/viewform",
      ),
    ).toBe("Les Misérables Staff Application");
    expect(
      formSourceDisplay(
        "Form · docs.google.com",
        "https://docs.google.com/forms/d/e/abc/viewform",
      ),
    ).toBe("docs.google.com");
  });
});

describe("docTabFromWorkspace", () => {
  it("reads sourceUrl off a workspace tab", () => {
    expect(
      docTabFromWorkspace({
        id: "fp-1",
        label: "Application",
        sourceUrl: "https://docs.google.com/forms/d/e/abc/viewform#section",
      }),
    ).toEqual({
      id: "fp-1",
      label: "Application",
      sourceUrl: "https://docs.google.com/forms/d/e/abc/viewform",
    });
  });
});
