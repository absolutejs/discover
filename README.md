# @absolutejs/discover

Find the right **person** to contact at a company — the decision-maker PDL/Apollo
charge per person-search for. Provider-agnostic orchestration: it consults
importable **dataset adapters** first (free), then falls to **LLM + web** only
when it needs more.

> Licensed under **BSL 1.1** (converts to Apache 2.0 on 2030-06-06). Use it to
> build your product; you may not host it as a competing prospecting/sales-
> intelligence SaaS. See `LICENSE`.

```ts
import { discoverContacts } from "@absolutejs/discover";

await discoverContacts(
  { company: "Acme", domain: "acme.com", roleIntent: "head of partnerships" },
  { sources: [secEdgar, gleif], search: braveSearch, extract: askClaude },
);
// → [{ fullName: "Jane Doe", title: "Head of Partnerships", confidence: 90,
//      linkedinUrl: "...", source: "...", reason: "listed as partnerships lead" }]
```

## The dataset adapter contract

Open-data sources are importable adapters implementing one interface, so seeded
public data is free and the paid LLM/web path is the fallback:

```ts
type DatasetSource = {
  name: string;
  findPeople?: (q: DatasetQuery) => Promise<NormalizedPerson[]>;
  findCompany?: (q: { name?; domain? }) => Promise<NormalizedCompany | null>;
};
```

`@absolutejs/dataset-gleif`, `-sec-edgar`, `-github`, … each implement this over
a public dataset and normalize to one shape. **Adapters are pure importers of
public data.** The self-collected, self-healing dataset (learned email patterns,
the cross-member graph, outcomes) is deliberately **not** an adapter — it stays
private; it's the product.

## Bring your own LLM + web

`discover` stays provider-agnostic — you inject the capabilities:

```ts
type DiscoverDeps = {
  search?: (query: string) => Promise<WebSearchResult[]>; // Brave, SerpAPI, RAG…
  extract?: (prompt: string) => Promise<string>; // any LLM completion
  sources?: DatasetSource[]; // importable adapters
};
```

With no deps it returns only what the adapters provide. With `search` + `extract`
it discovers from the open web (the LLM is told to use _only_ people who appear
in the results — never to invent names). Results are deduped and ranked by
evidence and confidence. Use the structured result to distinguish a completed
empty search from unavailable or partial research. Caller cancellation and invalid
query budgets throw; adapter and extraction failures are recorded as limitations.

## Source-bound discovery (0.1)

Prefer `discoverContactsWithEvidence(input, { searchEvidence, extract })`. `searchEvidence` returns `SearchResult` from `@absolutejs/search`; `extract` only interprets the supplied sources and must return JSON contacts with `fullName`, `title`, `source`, and an exact supporting `quote`. The array-returning `discoverContacts` and legacy `search` callback remain available, but extract-only hidden web research is no longer invoked. If additional research is desired, explicitly provide `research`, returning source-bound `SearchResult` evidence.

Inspect `status` before caching a negative result: `empty` is completed research, while `unavailable` or `partial` must not become evidence of absence. Optional dataset-cache persistence, capacity, negative TTL and in-flight coalescing are configured through `withCache`. Dataset identities remain adapter assertions; source-bound web contacts include their supporting excerpts. Distinct employer, profile and role identities are retained even when names match.

For server-side troubleshooting, supply `onDiagnostic(diagnostic)`. It receives
`stage` (`dataset`, `search`, or `extraction`), the original caught `error`, and,
for unsuccessful structured searches, `source`, `status`, and `limitations`.
Use this to distinguish local pacing from provider limits and malformed extraction
from provider failures. These diagnostics can contain sensitive provider details;
retain them in server telemetry, not user-facing responses. Public limitations
remain stable. Synchronous observer exceptions are ignored and caller cancellation
continues to throw.

## Full documents and model capacity

For retrieved pages or PDFs, supply `fitsExtractionPrompt`. Count the **complete**
request with your provider, including system instructions, structured-output tools,
output tokens and a safety margin. With `@absolutejs/ai`, use
`inspectAIContext(provider, request).withinWorkingLimit` (await the inspection),
and keep the default context policy enabled on the actual generation call.

Discovery deduplicates repeated source URLs/passages and checks each prompt before
extraction. Oversized evidence is partitioned into sequential batches; oversized
individual passages are split with overlap, without dropping characters. Each
batch's contacts are validated against the full retained sources. If a later batch
fails, earlier contacts survive with `partial` status. Persist the original search
results and cache successful `extract(prompt)` results by a stable prompt identity
before starting another paid call. Resuming then reuses completed work. Do not
silently turn a partial result into a completed negative lookup.

The fit callback is optional for compatibility with existing snippet-only callers;
without it, discovery cannot know your model's capacity and does not partition.
Do not use character counts as production token estimates. The exported
`partitionDiscoveryEvidence` and `deduplicateDiscoveryEvidence` utilities are also
available for other source-grounded extraction pipelines.

## Doctor

Run `absolute doctor --discover` with Doctor 0.18. Doctor checks the second
argument of both discovery functions. Supply a dataset with `findPeople` or
pair `extract` with `search`, `searchEvidence` or `research`. GLEIF 0.0.4 only
looks up companies. A dataset contract alone does not prove contact coverage.
For live failures use `discoverContactsWithEvidence` and an `onDiagnostic`
callback. Count events by stage and keep provider errors out of public reports.
Doctor does not execute callbacks or send searches.
