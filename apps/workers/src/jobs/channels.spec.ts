import { describe, expect, it } from "vitest";
import { pickChannels } from "./dispatch";

describe("notification channels", () => {
  it("sends what a job asks for when the person hasn't changed their settings", () => {
    expect(pickChannels(["email", "push"], undefined, ["in_app"])).toEqual(["in_app", "email", "push"]);
  });
  it("respects a person who switched a channel off for that category", () => {
    expect(pickChannels(["email", "push"], ["push"], ["in_app"])).toEqual(["in_app", "push"]);
    expect(pickChannels(["email"], [], ["in_app"])).toEqual(["in_app"]);
  });
  it("falls back to the person's settings, then the defaults", () => {
    expect(pickChannels(undefined, ["email"], ["push"])).toEqual(["in_app", "email"]);
    expect(pickChannels(undefined, undefined, ["push"])).toEqual(["in_app", "push"]);
    expect(pickChannels(undefined, undefined, undefined)).toEqual(["in_app"]);
  });
});
