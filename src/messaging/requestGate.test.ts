/** @jest-environment node */
import { ACCESS_DENIED_BACKOFF_MS } from "../config/network";
import { AccessDeniedError } from "./errors";
import { RequestGate } from "./requestGate";

function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    set: (value: number) => {
      time = value;
    },
    sleep: async (milliseconds: number) => {
      time += milliseconds;
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("RequestGate", () => {
  it("paces request starts through an injected clock and sleep", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({
      ratePerSecond: 2,
      now: clock.now,
      sleep: clock.sleep,
    });
    const starts: number[] = [];

    await Promise.all(
      Array.from({ length: 4 }, () =>
        gate.run(async () => {
          starts.push(clock.now());
        }),
      ),
    );

    expect(starts).toEqual([0, 500, 1000, 1500]);
  });

  it("keeps FIFO order across callers", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({
      ratePerSecond: 1,
      now: clock.now,
      sleep: clock.sleep,
    });
    const release = deferred<void>();
    const starts: { name: string; at: number }[] = [];

    const first = gate.run(async () => {
      starts.push({ name: "first", at: clock.now() });
      await release.promise;
    });
    const second = gate.run(async () => {
      starts.push({ name: "second", at: clock.now() });
    });
    const third = gate.run(async () => {
      starts.push({ name: "third", at: clock.now() });
    });

    release.resolve();
    await Promise.all([first, second, third]);

    expect(starts).toEqual([
      { name: "first", at: 0 },
      { name: "second", at: 1000 },
      { name: "third", at: 2000 },
    ]);
  });

  it("does not burst queued calls after an idle period", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({
      ratePerSecond: 1,
      now: clock.now,
      sleep: clock.sleep,
    });
    const starts: number[] = [];

    await gate.run(async () => {
      starts.push(clock.now());
    });
    clock.set(10_000);
    await Promise.all(
      Array.from({ length: 3 }, () =>
        gate.run(async () => {
          starts.push(clock.now());
        }),
      ),
    );

    expect(starts).toEqual([0, 10_000, 11_000, 12_000]);
  });

  it("blocks after access denial and rejects callers without invoking them", async () => {
    const clock = fakeClock();
    const sleep = jest.fn(clock.sleep);
    const gate = new RequestGate({ now: clock.now, sleep });
    const denied = jest.fn(async () => {
      throw new AccessDeniedError();
    });
    await expect(gate.run(denied)).rejects.toBeInstanceOf(AccessDeniedError);

    const blockedCall = jest.fn(async () => undefined);
    await expect(gate.run(blockedCall)).rejects.toBeInstanceOf(AccessDeniedError);
    expect(gate.isBlocked()).toBe(true);
    expect(gate.retryAt()).toBe(60_000);
    expect(blockedCall).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
  });

  it("admits exactly one probe and rejects concurrent callers while it is running", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({ now: clock.now, sleep: clock.sleep });
    await expect(
      gate.run(async () => {
        throw new AccessDeniedError();
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    clock.set(gate.retryAt() ?? 0);

    const release = deferred<void>();
    const probe = gate.run(async () => {
      await release.promise;
      return "recovered";
    });
    await Promise.resolve();
    await Promise.resolve();

    const concurrentCall = jest.fn(async () => "unexpected");
    await expect(gate.run(concurrentCall)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    expect(concurrentCall).not.toHaveBeenCalled();

    release.resolve();
    await expect(probe).resolves.toBe("recovered");
    expect(gate.isBlocked()).toBe(false);
    expect(gate.retryAt()).toBeNull();
  });

  it("resets the backoff after a successful probe", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({ now: clock.now, sleep: clock.sleep });

    await expect(
      gate.run(async () => {
        throw new AccessDeniedError();
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    clock.set(gate.retryAt() ?? 0);
    await gate.run(async () => undefined);
    await expect(
      gate.run(async () => {
        throw new AccessDeniedError();
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);

    expect(gate.retryAt()).toBe(clock.now() + ACCESS_DENIED_BACKOFF_MS[0]);
  });

  it("advances through backoff steps and caps at the final delay", async () => {
    const clock = fakeClock();
    const gate = new RequestGate({ now: clock.now, sleep: clock.sleep });

    for (const delay of [
      ...ACCESS_DENIED_BACKOFF_MS,
      ACCESS_DENIED_BACKOFF_MS[ACCESS_DENIED_BACKOFF_MS.length - 1],
    ]) {
      await expect(
        gate.run(async () => {
          throw new AccessDeniedError();
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      expect(gate.retryAt()).toBe(clock.now() + delay);
      clock.set(gate.retryAt() ?? 0);
    }
  });
});
