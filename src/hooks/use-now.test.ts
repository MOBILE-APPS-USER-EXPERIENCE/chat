/** @jest-environment node */

import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { useNow } from "./use-now";

function Probe({ intervalMs }: Readonly<{ intervalMs: number }>) {
  return createElement("now", null, useNow(intervalMs));
}

function textOf(renderer: ReactTestRenderer | undefined): string | null {
  const json = renderer?.toJSON();
  if (json === null || json === undefined || Array.isArray(json)) return null;
  return String(json.children?.[0] ?? "");
}

describe("useNow", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("starts with the current time and refreshes on the interval", () => {
    jest.setSystemTime(1_000);
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(createElement(Probe, { intervalMs: 60_000 }));
    });
    expect(textOf(renderer)).toBe("1000");

    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    expect(textOf(renderer)).toBe("61000");
  });

  it("clears the interval on unmount", () => {
    jest.setSystemTime(1_000);
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(createElement(Probe, { intervalMs: 60_000 }));
    });
    act(() => {
      renderer?.unmount();
    });
    expect(jest.getTimerCount()).toBe(0);
  });
});
