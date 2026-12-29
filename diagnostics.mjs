// Inspect request and dependency arguments separately. Never call sources.
const targets = [
  "discoverContacts",
  "discoverContactsWithEvidence",
  "discoveryQueries",
  "partitionDiscoveryEvidence",
  "deduplicateDiscoveryEvidence",
  "mergeDiscoveredContacts",
  "withCache",
].map((name) => ({
  name,
  from: "@absolutejs/discover",
  ...(name === "withCache" ? { methods: ["findPeople", "findCompany"] } : {}),
}));
function inspectDiscover(r, { absent, unknown }) {
  const { call, errors, warnings, pending, get, prod } = r;
  const { name, method } = call;
  const second = (key) => call.argumentLiteral(1, key);
  function callback(value, label, optional = false) {
    if (value === unknown) pending.add(label);
    else if (value !== true && !(optional && value === absent))
      errors.add("Supply a function for " + label);
  }
  function text(value, key) {
    if (value === unknown) pending.add(key);
    else if (typeof value !== "string" || !value.trim())
      errors.add("Provide nonblank " + key);
  }
  if (
    [
      "partitionDiscoveryEvidence",
      "deduplicateDiscoveryEvidence",
      "mergeDiscoveredContacts",
    ].includes(name)
  ) {
    if (name === "partitionDiscoveryEvidence")
      callback(call.argumentCallback(1), "fits");
    const items = call.members("$self", "list");
    if (!items) {
      if (get("$self") === unknown && !call.objectLiteral("$self"))
        pending.add("items");
      else errors.add("Supply an array");
      return;
    }
    for (const item of items) {
      if (name === "mergeDiscoveredContacts") {
        text(item.literal("fullName"), "fullName");
        text(item.literal("source"), "source");
        const score = item.literal("confidence");
        if (score === unknown) pending.add("confidence");
        else if (!Number.isFinite(score) || score < 0 || score > 100)
          errors.add("Use confidence from 0 to 100");
      } else {
        text(item.literal("url"), "url");
        const passages = item.list("excerpts");
        if (!passages) {
          if (item.literal("excerpts") === unknown) pending.add("excerpts");
          else errors.add("Supply an array of excerpts");
        } else
          for (const passage of passages) {
            if (passage === unknown) pending.add("excerpt");
            else if (typeof passage !== "string")
              errors.add("Use string excerpts");
          }
      }
    }
    return;
  }
  if (name === "withCache") {
    if (method) {
      if (!r.object("$self")) return;
      const company = method === "findCompany" ? "name" : "company";
      r.optionalText(company);
      r.optionalText("domain");
      if (get(company) === absent && get("domain") === absent)
        warnings.add("Check whether the source supports an unfiltered lookup");
      if (method === "findPeople") {
        r.limit("limit", 0);
        r.optionalText("roleIntent");
      } else if (get("company") !== absent)
        warnings.add("Use name for a company lookup");
      if (call.receiverCallback(method) === absent)
        errors.add("The wrapped source does not provide " + method);
      return;
    }
    if (r.object("$self")) {
      r.text("name");
      r.callback("findPeople", true);
      r.callback("findCompany", true);
      if (get("findPeople") === absent && get("findCompany") === absent)
        errors.add("Supply a dataset lookup");
    }
    r.secondary("capacity", 1);
    r.secondary("ttlMs", 0);
    r.secondary("emptyTtlMs", 0);
    r.secondCallback("now");
    if (second("store") !== absent) {
      r.secondCallback("store.get", false);
      r.secondCallback("store.set", false);
    }
    return;
  }
  r.text("company");
  for (const field of ["domain", "roleIntent", "context"])
    r.optionalText(field);
  r.limit("limit");
  if (typeof get("limit") === "number" && get("limit") > 25)
    warnings.add("Discover caps the returned contacts at 25");
  if (name === "discoveryQueries") return;
  for (const field of [
    "onDiagnostic",
    "search",
    "searchEvidence",
    "research",
    "extract",
    "fitsExtractionPrompt",
  ])
    r.secondCallback(field);
  r.secondary("maxQueries", 1);
  if (typeof second("maxQueries") === "number" && second("maxQueries") > 5)
    errors.add("Use maxQueries from 1 to 5");
  const always = second("alwaysExtract");
  if (always === unknown) pending.add("alwaysExtract");
  else if (always !== absent && typeof always !== "boolean")
    errors.add("Specify a boolean for alwaysExtract");
  const sources = call.argumentMembers(1, "sources", "list");
  let people = false;
  if (sources) {
    for (const source of sources) {
      text(source.literal("name"), "source name");
      const lookup = source.callback("findPeople");
      callback(lookup, "findPeople", true);
      if (lookup !== absent) people = true;
    }
  } else if (second("sources") !== absent) {
    if (second("sources") === unknown) pending.add("sources");
    else errors.add("Supply an array of sources");
    people = true;
  }
  const extract = second("extract") !== absent;
  const search = ["search", "searchEvidence", "research"].some(
    (field) => second(field) !== absent,
  );
  if (!people && !(extract && search))
    warnings.add(
      "Provide a people dataset or extraction with an evidence source",
    );
  else if (search !== extract)
    warnings.add("The research path needs both search or research and extract");
  if (always === true && prod)
    warnings.add(
      "alwaysExtract can incur additional searches after dataset hits",
    );
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "discover diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectDiscover);
  },
};
