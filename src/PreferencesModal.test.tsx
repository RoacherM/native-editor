import { describe, expect, open, test } from "nsh/test";

describe("Preferences font family combobox", () => {
  test("filters installed fonts, selects a family, and preserves an unavailable saved family", async () => {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.fontFamily": "A Font That Is Not Installed" },
    });

    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    expect(app.shows("id:font-family-combobox")).toBe(true);
    expect(app.shows("id:font-family-input")).toBe(true);
    expect(app.value("id:font-family-input")).toBe("A Font That Is Not Installed");

    await app.type("id:font-family-input", "Menlo");
    await app.waitFor("id:font-family-option-Menlo");
    await app.press("id:font-family-option-Menlo");
    await app.waitUntil(() => app.value("id:font-family-input") === "Menlo", { timeout: 3000 });
    expect(app.storage()["aed.fontFamily"]).toBe("Menlo");

    await app.press("id:font-size-inc");
    expect(app.shows("text:15px")).toBe(true);
    await app.press("id:font-reset-btn");
    expect(app.shows("text:14px")).toBe(true);

    // Closing Preferences while the Combobox list is open resets the dropdown cleanly.
    await app.type("id:font-family-input", "Men");
    await app.waitFor("id:font-family-option-Menlo");
    await app.press("id:font-dialog-close");
    await app.waitUntil(() => !app.shows("id:font-settings-dialog"), { timeout: 3000 });
    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    expect(app.shows("id:font-family-option-Menlo")).toBe(false);
  });
});
