// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

// The switches that hid built features were removed (owner's decision of
// 22 November 2026); the ones left hide what is not built and stay off. Only
// the pre-launch pop-up differs in the
// launch-configuration test build, whose value next.config.js fixes at build
// time ("0" in every production build; scripts/launch-config-build.test.mjs).
async function loadSwitches(buildValue: string | undefined) {
  vi.resetModules();
  if (buildValue === undefined) vi.stubEnv("VERIFYMZANSI_LAUNCH_CONFIG_BUILD", undefined);
  else vi.stubEnv("VERIFYMZANSI_LAUNCH_CONFIG_BUILD", buildValue);
  const [flag, hidden, banner] = await Promise.all([
    import("@/lib/launch-config"),
    import("@/lib/hidden-features"),
    import("@/lib/prelaunch-banner"),
  ]);
  return { flag, hidden, banner };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** Switches that stay off because what they show is not built (the review of
 * launch checklist item 71): package teams (item 15). */
const STILL_OFF = ["SHOW_PACKAGE_TEAMS"];

describe("launch configuration switches", () => {
  for (const value of [undefined, "0", "", "true", "yes", " 1"])
    it(`keep production values when the build value is ${JSON.stringify(value)}`, async () => {
      const { flag, hidden, banner } = await loadSwitches(value);
      expect(flag.LAUNCH_CONFIG_BUILD).toBe(false);
      expect(Object.keys(hidden)).toEqual(STILL_OFF);
      for (const [name, on] of Object.entries(hidden)) expect(on, name).toBe(false);
      expect(banner.PRELAUNCH_BANNER_ENABLED).toBe(true);
    });

  it("turn only the pre-launch pop-up off in the launch-configuration test build", async () => {
    const { flag, hidden, banner } = await loadSwitches("1");
    expect(flag.LAUNCH_CONFIG_BUILD).toBe(true);
    for (const [name, on] of Object.entries(hidden)) expect(on, name).toBe(false);
    expect(banner.PRELAUNCH_BANNER_ENABLED).toBe(false);
  });

  it("list only the pre-launch pop-up in the launch table", async () => {
    const { flag } = await loadSwitches(undefined);
    expect(flag.LAUNCH_VALUES).toEqual({ PRELAUNCH_BANNER_ENABLED: false });
  });
});
