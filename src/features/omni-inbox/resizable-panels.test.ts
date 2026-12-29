// [CUSTOM — Angkon's fork] Resizable panel width clamp tests.
import { describe, expect, it } from "vitest";
import {
  clampPanelWidths,
  LEFT_DEFAULT,
  LEFT_MAX,
  LEFT_MIN,
  RIGHT_DEFAULT,
  RIGHT_MAX,
  RIGHT_MIN,
} from "./resizable-panels";

describe("clampPanelWidths", () => {
  it("defaults when missing/invalid", () => {
    expect(clampPanelWidths(null)).toEqual({ left: LEFT_DEFAULT, right: RIGHT_DEFAULT });
    expect(clampPanelWidths({ left: NaN, right: undefined })).toEqual({
      left: LEFT_DEFAULT,
      right: RIGHT_DEFAULT,
    });
  });
  it("keeps in-range widths", () => {
    expect(clampPanelWidths({ left: 400, right: 300 })).toEqual({ left: 400, right: 300 });
  });
  it("clamps to min/max", () => {
    expect(clampPanelWidths({ left: 10, right: 9999 })).toEqual({
      left: LEFT_MIN,
      right: RIGHT_MAX,
    });
    expect(clampPanelWidths({ left: 9999, right: 10 })).toEqual({
      left: LEFT_MAX,
      right: RIGHT_MIN,
    });
  });
});
