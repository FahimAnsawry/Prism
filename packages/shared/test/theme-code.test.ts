import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_FORMATS, themeCode } from "../src/index.js";

describe("themeCode", () => {
  it("writes Tailwind v4 + shadcn/ui CSS with both modes", () => {
    const css = themeCode(DEFAULT_THEME, "css");
    expect(css).toContain("@theme inline {");
    expect(css).toContain("  --color-primary: var(--primary);");
    expect(css).toContain(":root {");
    expect(css).toContain(`  --primary: ${DEFAULT_THEME.light.primary};`);
    expect(css).toContain(".dark {");
    expect(css).toContain(`  --primary: ${DEFAULT_THEME.dark.primary};`);
  });

  it("writes plain CSS variables with the radius and spacing in rem", () => {
    const css = themeCode(DEFAULT_THEME, "css-vars");
    expect(css).toContain(`  --radius: ${DEFAULT_THEME.radius / 16}rem;`);
    expect(css).toContain(`  --spacing: ${DEFAULT_THEME.spacing / 16}rem;`);
    expect(css).toContain(".text-h1 {");
    expect(css).toContain("  font-size: var(--text-h1);");
  });

  it("writes JSON tokens with hex colors for each mode", () => {
    const tokens = JSON.parse(themeCode(DEFAULT_THEME, "json")) as {
      colors: Record<"light" | "dark", Record<string, string>>;
      radius: Record<string, number>;
      spacing: number;
    };
    expect(tokens.colors.light["primary"]).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
    expect(tokens.colors.dark["background"]).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
    // Light text on a dark ground and the other way round.
    expect(tokens.colors.light["background"]).not.toBe(tokens.colors.dark["background"]);
    expect(tokens.radius["full"]).toBe(9999);
    expect(tokens.spacing).toBe(DEFAULT_THEME.spacing);
  });

  it("writes a Flutter theme file", () => {
    const dart = themeCode(DEFAULT_THEME, "dart");
    expect(dart).toContain("import 'package:flutter/material.dart';");
    expect(dart).toContain("class PrismTokens extends ThemeExtension<PrismTokens> {");
    expect(dart).toContain("required this.mutedForeground,");
    expect(dart).toMatch(/primary: Color\(0x[0-9A-Fa-f]{8}\),/);
  });

  it("answers every format it lists", () => {
    for (const format of THEME_FORMATS) {
      expect(themeCode(DEFAULT_THEME, format).length).toBeGreaterThan(100);
    }
  });
});
