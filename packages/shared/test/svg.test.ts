import { describe, expect, it } from "vitest";
import { isSafeSvgAttribute, isSafeSvgStyle } from "../src/index.js";

describe("isSafeSvgAttribute", () => {
  it("keeps ordinary presentation attributes", () => {
    expect(isSafeSvgAttribute("rect", "fill", "#ff0000")).toBe(true);
    expect(isSafeSvgAttribute("path", "d", "M0 0L10 10")).toBe(true);
    expect(isSafeSvgAttribute("rect", "fill", "url(#gradient)")).toBe(true);
    expect(isSafeSvgAttribute("use", "href", "#icon")).toBe(true);
    expect(isSafeSvgAttribute("use", "xlink:href", "#icon")).toBe(true);
  });

  it("drops event handlers, whatever their case", () => {
    expect(isSafeSvgAttribute("svg", "onload", "alert(1)")).toBe(false);
    expect(isSafeSvgAttribute("rect", "OnClick", "alert(1)")).toBe(false);
    expect(isSafeSvgAttribute("animate", "onbegin", "alert(1)")).toBe(false);
  });

  it("drops links that leave the file, except an inline image on <image>", () => {
    expect(isSafeSvgAttribute("use", "href", "javascript:alert(1)")).toBe(false);
    expect(isSafeSvgAttribute("use", "href", "https://evil.example/x.svg#a")).toBe(false);
    expect(isSafeSvgAttribute("image", "href", "https://evil.example/a.png")).toBe(false);
    expect(isSafeSvgAttribute("image", "href", "data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeSvgAttribute("image", "href", "data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isSafeSvgAttribute("use", "href", "data:image/png;base64,iVBORw0KGgo=")).toBe(false);
  });

  it("sees through spaces and control characters hiding a script URL", () => {
    expect(isSafeSvgAttribute("rect", "filter", "java\tscript:alert(1)")).toBe(false);
    expect(isSafeSvgAttribute("a", "href", " javascript:alert(1)")).toBe(false);
  });

  it("drops CSS that loads a file or runs script", () => {
    expect(isSafeSvgAttribute("rect", "style", "fill: url(https://evil.example/x)")).toBe(false);
    expect(isSafeSvgAttribute("rect", "style", "background: image-set('x.png' 1x)")).toBe(false);
    expect(isSafeSvgAttribute("rect", "style", "width: expression(alert(1))")).toBe(false);
    expect(isSafeSvgAttribute("rect", "style", "fill: red; stroke: blue")).toBe(true);
  });

  it("drops attribute names that aren't names, and animation targets", () => {
    expect(isSafeSvgAttribute("rect", "x y", "1")).toBe(false);
    expect(isSafeSvgAttribute("set", "attributeName", "href")).toBe(false);
  });
});

describe("isSafeSvgStyle", () => {
  it("keeps plain styles and fragment references", () => {
    expect(isSafeSvgStyle(".a { fill: #fff; } .b { mask: url(#m); }")).toBe(true);
  });

  it("refuses imports, external urls and script", () => {
    expect(isSafeSvgStyle("@import 'https://evil.example/a.css';")).toBe(false);
    expect(isSafeSvgStyle(".a { background: url('https://evil.example/a.png'); }")).toBe(false);
    expect(isSafeSvgStyle(".a { behavior: url(x.htc); }")).toBe(false);
  });

  it("decodes escapes and drops comments before it checks", () => {
    // \75 is "u": the browser reads url(…).
    expect(isSafeSvgStyle(".a { background: \\75 rl(https://evil.example/a.png); }")).toBe(false);
    expect(isSafeSvgStyle(".a { background: u/**/rl(https://evil.example/a.png); }")).toBe(false);
  });
});
