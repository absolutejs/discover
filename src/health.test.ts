import { beforeEach, expect, test } from "bun:test";
import { discoverContactsWithEvidence } from "./discover";
import { clearDiscoverHealthLog, createDiscoverHealthChecks } from "./health";
import { discoverHealthEvents } from "./healthLog";
import type { DatasetSource } from "./types";

const evidence = {
  id: "team",
  url: "https://acme.test/team",
  title: "Team",
  excerpts: ["Jane Doe is CEO at Acme."],
  retrievedAt: "2026-09-26",
};
const searchAnswering =
  (status: "ok" | "quota_exceeded" | "rate_limited" | "cancelled") =>
  async (query: string) => ({
    provider: "brave",
    version: "1",
    query,
    status,
    sources: status === "ok" ? [evidence] : [],
    attempts: [],
    limitations: [],
  });
const extracted = JSON.stringify([
  {
    fullName: "Jane Doe",
    title: "CEO",
    source: evidence.url,
    quote: "Jane Doe is CEO at Acme.",
    reason: "leads",
  },
]);

/* A source failing the way @absolutejs/dataset-* sources do. */
const failingSource = (name: string, reason: string, status?: number) =>
  ({
    name,
    findPeople: async () => {
      throw Object.assign(new Error(`${name} PRIVATE failure Acme`), {
        name: "DatasetSourceError",
        reason,
        status,
      });
    },
  }) satisfies DatasetSource;
const answeringSource = { name: "gleif", findPeople: async () => [] };

const check = async (name: string) => {
  const found = createDiscoverHealthChecks({ graceMs: 0 }).find(
    (candidate) => candidate.name === name,
  );
  if (!found) throw new Error(`no ${name} check`);
  return found.check();
};

beforeEach(clearDiscoverHealthLog);

test("each dataset source is recorded, its failure in its own terms", async () => {
  const cases: [string, number | undefined, string][] = [
    ["credentials", 401, "credentials"],
    ["rate_limited", 429, "busy"],
    ["refused", 403, "permission"],
    ["refused", 400, "rejected"],
    ["down", 503, "down"],
    ["timeout", undefined, "timeout"],
    ["unreachable", undefined, "down"],
    ["invalid_response", 200, "protocol"],
  ];
  for (const [reason, status, kind] of cases) {
    clearDiscoverHealthLog();
    const result = await discoverContactsWithEvidence(
      { company: "Acme" },
      { sources: [failingSource("github", reason, status), answeringSource] },
    );
    expect(result.limitations).toContain("Dataset github unavailable");
    expect(
      discoverHealthEvents("dataset").map(({ key, kind }) => [key, kind]),
    ).toEqual([
      ["github", kind],
      ["gleif", "success"],
    ]);
  }
});

test("a refused dataset token fails at once, naming the source but nothing private", async () => {
  await discoverContactsWithEvidence(
    { company: "Acme" },
    { sources: [failingSource("github", "credentials", 401), answeringSource] },
  );
  const result = await check("discover_datasets");
  expect(result.status).toBe("fail");
  expect(result.message).toBe(
    "A contact discovery dataset failed: it refuses the app's token or key",
  );
  expect(result.observed?.failing).toEqual(["github"]);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|Acme/);
});

test("search: a used-up quota fails, a rate limit warns, a cancel isn't counted", async () => {
  await discoverContactsWithEvidence(
    { company: "Acme" },
    { searchEvidence: searchAnswering("quota_exceeded"), extract: async () => "[]" },
  );
  expect((await check("discover_search")).status).toBe("fail");

  clearDiscoverHealthLog();
  await discoverContactsWithEvidence(
    { company: "Acme" },
    { searchEvidence: searchAnswering("rate_limited"), extract: async () => "[]" },
  );
  expect((await check("discover_search")).status).toBe("warn");

  clearDiscoverHealthLog();
  await discoverContactsWithEvidence(
    { company: "Acme" },
    { searchEvidence: searchAnswering("cancelled"), extract: async () => "[]" },
  );
  expect(discoverHealthEvents("search")).toEqual([]);
});

test("extraction: unreadable output is a protocol failure; a good answer is success", async () => {
  await discoverContactsWithEvidence(
    { company: "Acme" },
    { searchEvidence: searchAnswering("ok"), extract: async () => "not JSON" },
  );
  expect(discoverHealthEvents("extraction").map((event) => event.kind)).toEqual([
    "protocol",
  ]);
  expect((await check("discover_extraction")).message).toContain(
    "its answers can't be read",
  );

  await discoverContactsWithEvidence(
    { company: "Acme", domain: "acme.test" },
    { searchEvidence: searchAnswering("ok"), extract: async () => extracted },
  );
  expect(discoverHealthEvents("extraction").at(-1)?.kind).toBe("success");
});

test("a throwing research fallback still rejects, and is recorded", async () => {
  const failure = Object.assign(new Error("research down"), { status: 503 });
  await expect(
    discoverContactsWithEvidence(
      { company: "Acme" },
      {
        extract: async () => "[]",
        research: async () => {
          throw failure;
        },
      },
    ),
  ).rejects.toBe(failure);
  expect(
    discoverHealthEvents("search").map(({ key, kind }) => [key, kind]),
  ).toEqual([["research", "down"]]);
});

test("the caller's abort isn't recorded as a failure", async () => {
  const controller = new AbortController();
  const source = {
    name: "github",
    findPeople: async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    },
  };
  await expect(
    discoverContactsWithEvidence(
      { company: "Acme", signal: controller.signal },
      { sources: [source] },
    ),
  ).rejects.toThrow();
  expect(discoverHealthEvents("dataset")).toEqual([]);
});
