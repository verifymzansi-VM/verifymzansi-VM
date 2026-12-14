import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertCompleteFoundationSources,
  cleanTypesDatabaseUri,
  inspectApiTypes,
  roleTypeSource,
} from "./lib/foundation-api-contracts.mjs";

const raw = "postgresql://postgres@127.0.0.1:55442/postgres";
const functions = [
  {
    name: "test_command",
    returns: "jsonb",
    arguments: [
      { name: "p_id", sqlType: "uuid", optional: false },
      { name: "p_limit", sqlType: "integer", optional: true },
    ],
  },
];
const source = `export type Database = { api: {
  Tables: { [_ in never]: never }; Views: { [_ in never]: never };
  Enums: { [_ in never]: never }; CompositeTypes: { [_ in never]: never };
  Functions: { test_command: { Args: { p_id: string; p_limit?: number }; Returns: Json } };
} };`;

test("generation URI can address only the fresh database on the owned loopback port", () => {
  const uri = cleanTypesDatabaseUri(raw, "foundation_baseline_replay");
  assert.equal(uri.pathname, "/foundation_baseline_replay");
  assert.equal(uri.hostname, "127.0.0.1");
  for (const value of [
    raw + "?host=remote.example",
    raw + "#fragment",
    raw.replace("127.0.0.1", "remote.example"),
    raw.replace("55442", "5432"),
    raw.replace("postgres@", "authenticator@"),
    raw.replace("/postgres", "/other"),
    raw.replace("postgresql:", "https:"),
  ])
    assert.throws(() => cleanTypesDatabaseUri(value, "foundation_baseline_replay"));
  assert.throws(() => cleanTypesDatabaseUri(raw, "postgres"));
});

test("API type AST matches exact schema, RPC names, arguments and default optionality", () => {
  assert.equal(inspectApiTypes(source, functions), 1);
  for (const value of [
    source.replace("api:", "private:"),
    source.replace("p_id: string", "p_id?: string"),
    source.replace("p_id: string", "p_id: string; p_id: number"),
    source.replace("Functions: {", "Functions: { [key: string]: unknown;"),
    source.replace("Args: {", "Args: { [key: string]: unknown;"),
    source.replace("p_id: string", "p_id: number"),
    source.replace("Returns: Json", "Returns: unknown"),
    source.replace("p_limit?:", "p_limit:"),
    source.replace("p_limit?: number", "p_other?: number"),
    source.replace("test_command:", "raw_command:"),
    source.replace("Functions: {", "Functions: { unexpected: { Args: {}; Returns: Json };"),
    source.replace("Tables: { [_ in never]: never }", "Tables: { secrets: { Row: unknown } }"),
    source.replace("Tables: { [_ in never]: never }", "Tables: { [key: string]: unknown }"),
    source.slice(0, -5),
  ])
    assert.throws(() => inspectApiTypes(value, functions));
});

test("a reviewed uuid array argument accepts both generator spellings and nothing looser", () => {
  const ids = [
    {
      name: "id_command",
      returns: "jsonb",
      arguments: [{ name: "p_ids", sqlType: "uuid[]", optional: true }],
    },
  ];
  const typed = (type) =>
    source.replace(
      "test_command: { Args: { p_id: string; p_limit?: number }; Returns: Json }",
      `id_command: { Args: { p_ids?: ${type} }; Returns: Json }`
    );
  assert.equal(inspectApiTypes(typed("(string)[]"), ids), 1);
  assert.equal(inspectApiTypes(typed("string[]"), ids), 1);
  for (const type of ["string", "(number)[]", "unknown[]", "Json"])
    assert.throws(() => inspectApiTypes(typed(type), ids));
});

test("an exact manifest match cannot legitimise forbidden fixture identity APIs", () => {
  for (const name of [
    "grant_intro_trial",
    "record_identity_ban",
    "rename_transport_resource",
    "enqueue_transport_reconciliation",
  ])
    assert.throws(() =>
      inspectApiTypes(source.replace("test_command:", `${name}:`), [{ ...functions[0], name }])
    );
});

test("zero-argument RPCs must have the generator's closed empty argument record", () => {
  const empty = source.replace("{ p_id: string; p_limit?: number }", "Record<PropertyKey, never>");
  assert.equal(
    inspectApiTypes(empty, [{ name: "test_command", returns: "jsonb", arguments: [] }]),
    1
  );
  assert.throws(() =>
    inspectApiTypes(empty.replace("Record<PropertyKey, never>", "Record<string, unknown>"), [
      { name: "test_command", returns: "jsonb", arguments: [] },
    ])
  );
});

test("role aliases are nonempty and contain only each role's observed RPC grants", () => {
  const text = roleTypeSource([
    { name: "public_read", execute: { anon: true, authenticated: true, service_role: false } },
    { name: "owner_command", execute: { anon: false, authenticated: true, service_role: false } },
    { name: "service_command", execute: { anon: false, authenticated: false, service_role: true } },
  ]);
  assert.equal(typeof text, "string");
  assert.match(text, /FoundationPublicDatabase[^\n]+"public_read"[^\n]+/);
  assert.match(text, /FoundationAuthenticatedDatabase[^\n]+"public_read" \| "owner_command"/);
  assert.match(text, /FoundationServiceDatabase[^\n]+"service_command"/);
  const publicLine = text
    .split("\n")
    .find((line) => line.includes("export type FoundationPublicDatabase"));
  assert.equal(publicLine.includes("owner_command"), false);
  assert.equal(publicLine.includes("service_command"), false);
});

test("new or removed migration sources cannot retain an apparently current old baseline", () => {
  assert.doesNotThrow(() =>
    assertCompleteFoundationSources({ a: "digest", b: "digest" }, ["b", "a"])
  );
  assert.throws(() => assertCompleteFoundationSources({ a: "digest" }, ["a", "new_migration"]));
  assert.throws(() => assertCompleteFoundationSources({ a: "digest", removed: "digest" }, ["a"]));
});

test("posting terms published after the baseline must come from a database update", async () => {
  const { readFileSync } = await import("node:fs");
  const { assertPostingTermsCatalogueSinceBaseline: check } =
    await import("./lib/foundation-posting-terms-catalogue.mjs");
  const recorded = JSON.parse(
    readFileSync("database/foundation/assembly.json", "utf8")
  ).postingTermsCatalogue;
  const v3 = readFileSync(
    "database/foundation/updates/20261109173012_posting_terms_v3.sql",
    "utf8"
  );
  const v4 = readFileSync(
    "database/foundation/updates/20261112122001_publish_posting_terms_v4.sql",
    "utf8"
  );
  const switchToV4 = readFileSync(
    "database/foundation/updates/20261112173841_switch_posting_terms_v4.sql",
    "utf8"
  );
  const v5 = readFileSync(
    "database/foundation/updates/20261117082020_online_payment_limit.sql",
    "utf8"
  );
  const switchToV5 = readFileSync(
    "database/foundation/updates/20261117082021_switch_posting_terms_v5.sql",
    "utf8"
  );
  const v6 = readFileSync(
    "database/foundation/updates/20261123225900_posting_terms_v6.sql",
    "utf8"
  );
  const v7 = readFileSync(
    "database/foundation/updates/20261203225627_posting_terms_v7.sql",
    "utf8"
  );
  const v8 = readFileSync(
    "database/foundation/updates/20261205214600_posting_terms_v8.sql",
    "utf8"
  );
  const v9 = readFileSync(
    "database/foundation/updates/20261214100500_posting_terms_v9.sql",
    "utf8"
  );
  const update = [v3, v4, switchToV4, v5, switchToV5, v6, v7, v8, v9].join("\n");
  assert.equal(check(recorded, update), recorded);
  assert.throws(() => check(recorded, ""), /posting-v3 is not published by a database update/);
  assert.throws(
    () => check(recorded, update.replaceAll("p2X2YRoa", "q2X2YRoa")),
    /posting-v3 is not published by a database update/
  );
  // posting-v4 is published by its own update, which never makes it current;
  // the switch makes it current, as the catalogue's active version says.
  assert.throws(
    () => check(recorded, [v3, switchToV4, v5, switchToV5, v6, v7, v8, v9].join("\n")),
    /posting-v4 is not published by a database update/
  );
  assert.equal(v4.includes("update private.posting_terms_current"), false);
  // posting-v5 likewise: published by the limit update, made current by its switch.
  assert.throws(
    () => check(recorded, [v3, v4, switchToV4, switchToV5, v6, v7, v8, v9].join("\n")),
    /posting-v5 is not published by a database update/
  );
  assert.equal(v5.includes("update private.posting_terms_current"), false);
  // posting-v6 is published and made current by one update.
  assert.throws(
    () => check(recorded, [v3, v4, switchToV4, v5, switchToV5, v7, v8, v9].join("\n")),
    /posting-v6 is not published by a database update/
  );
  const publishV6Only = v6.replace(
    "update private.posting_terms_current set version='posting-v6' where singleton and version<>'posting-v6';",
    ""
  );
  assert.notEqual(publishV6Only, v6);
  // posting-v7 likewise: published and made current by one update.
  assert.throws(
    () => check(recorded, [v3, v4, switchToV4, v5, switchToV5, v6, v8, v9].join("\n")),
    /posting-v7 is not published by a database update/
  );
  const publishV7Only = v7.replace(
    "update private.posting_terms_current set version='posting-v7' where singleton and version<>'posting-v7';",
    ""
  );
  assert.notEqual(publishV7Only, v7);
  // posting-v8 likewise: published and made current by one update.
  assert.throws(
    () => check(recorded, [v3, v4, switchToV4, v5, switchToV5, v6, v7, v9].join("\n")),
    /posting-v8 is not published by a database update/
  );
  const publishV8Only = v8.replace(
    "update private.posting_terms_current set version='posting-v8' where singleton and version<>'posting-v8';",
    ""
  );
  assert.notEqual(publishV8Only, v8);
  // posting-v9 likewise: published and made current by one update.
  assert.throws(
    () => check(recorded, [v3, v4, switchToV4, v5, switchToV5, v6, v7, v8].join("\n")),
    /posting-v9 is not published by a database update/
  );
  const publishV9Only = v9.replace(
    "update private.posting_terms_current set version='posting-v9' where singleton and version<>'posting-v9';",
    ""
  );
  assert.notEqual(publishV9Only, v9);
  assert.throws(
    () =>
      check(
        recorded,
        [
          v3,
          v4,
          switchToV4,
          v5,
          switchToV5,
          publishV6Only,
          publishV7Only,
          publishV8Only,
          publishV9Only,
        ].join("\n")
      ),
    /differ from the version the database updates make current/
  );
  assert.throws(
    () =>
      check(
        recorded,
        [v3, v4, switchToV4, v5, switchToV5, v6, publishV7Only, publishV8Only, publishV9Only].join(
          "\n"
        )
      ),
    /differ from the version the database updates make current/
  );
  assert.throws(
    () =>
      check(
        recorded,
        [v3, v4, switchToV4, v5, switchToV5, v6, v7, publishV8Only, publishV9Only].join("\n")
      ),
    /differ from the version the database updates make current/
  );
  assert.throws(
    () =>
      check(recorded, [v3, v4, switchToV4, v5, switchToV5, v6, v7, v8, publishV9Only].join("\n")),
    /differ from the version the database updates make current/
  );
  assert.throws(
    () =>
      check(
        recorded,
        `${update}\nupdate private.posting_terms_current set version='posting-v1' where singleton;`
      ),
    /differ from the version the database updates make current/
  );
  const rewritten = structuredClone(recorded);
  rewritten.sourceHashes["src/lib/legal/terms-documents/posting-v1.json"] = "A".repeat(43);
  assert.throws(() => check(rewritten, update), /Published posting terms rewritten/);
});
