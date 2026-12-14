#!/usr/bin/env node
// Behaviour checks for 20261205214600_posting_terms_v8.sql (social media plan,
// WP6): posting-v8 is published with its catalogue hash and made
// current in one step; members accept it once; new payments record it; the
// preflight is read only; the rollback makes posting-v7 current again;
// re-applying is harmless; and the update refuses a different posting-v8
// document, a current version other than posting-v7 and a database without
// the social share update; once current, it offers social media sharing.
//
// Replays database/foundation (prelude, candidate.sql, every update before
// this one) into the throwaway, network-less Postgres 17 container of the SQL
// lint gate. Members act as `authenticated` with synthetic claims and a live
// session row; the website's server as `service_role`. The only stand-in is
// internal.current_verified_identity (the member's current accepted fact).
//
//   node --import tsx scripts/test-foundation-posting-terms-v8.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow, a bank or an email provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertReadOnlyPreflight } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  P30,
  ozowPurchase,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261205214600_posting_terms_v8.sql";
const CATALOGUE = JSON.parse(readFileSync("src/lib/legal/terms-documents/catalogue.json", "utf8"));
const V7 = { version: "posting-v7", document_hash: CATALOGUE.versions["posting-v7"] };
const V8 = { version: "posting-v8", document_hash: CATALOGUE.versions["posting-v8"] };
const SHARE_RULE = "internal.social_share_terms_versions()";
/** The catalogue versions whose published document has the section "Sharing
 * your post on our social media" (social-share): exactly the versions the
 * database lets a poster say yes under. */
const WITH_SHARE_SECTION = Object.keys(CATALOGUE.versions)
  .filter((version) =>
    JSON.parse(readFileSync(`src/lib/legal/terms-documents/${version}.json`, "utf8")).sections.some(
      (section) => section.id === "social-share"
    )
  )
  .sort();

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "terms-v8", title: "Posting terms v8" },
  async ({ database, check, kit, world, admin }) => {
    const { q, json, fails, member, preflight, fingerprint, step, steps, index } = kit;
    const currentTerms = () =>
      json(`select jsonb_build_object('version',c.version,'document_hash',v.document_hash)
        from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
        where c.singleton;`);
    const v8Rows = () =>
      q(
        "select coalesce(string_agg(document_hash, ','), '') from private.posting_terms_versions where version='posting-v8';"
      );
    const accept = (owner, terms) =>
      member(
        owner,
        `select api.accept_posting_terms('${terms.version}','${terms.document_hash}');`
      );
    const summary = (detail) => [["summary", detail]];
    const replica = (sql) =>
      q(`select set_config('session_replication_role','replica',false);
        ${sql}
        select set_config('session_replication_role','origin',false);`);

    // ---------------------------------------------------------- before
    const early = world.verified("terms-v8-early", admin);
    await check("before: posting-v7 is current and posting-v8 is not published", () => {
      assert.ok(["posting-v8", "posting-v9"].includes(CATALOGUE.active_version));
      assert.match(V8.document_hash, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(step.sql.includes(`values('posting-v8','${V8.document_hash}')`));
      assert.deepEqual(currentTerms(), V7);
      assert.equal(v8Rows(), "");
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v7 (update not applied); posting-v8 not published; accounts that accepted posting-v8: 0"
        )
      );
      assertReadOnlyPreflight(database, kit.preflightSql);
      assert.equal(json(accept(early, V7)).version, "posting-v7");
    });

    await check(
      "the update refuses a different posting-v8, another current version or no social share update",
      () => {
        // A posting-v8 row with another document (the guard trigger is bypassed
        // to plant it and to remove it again).
        replica(
          `insert into private.posting_terms_versions(version,document_hash) values('posting-v8','${"A".repeat(43)}');`
        );
        assert.deepEqual(
          preflight().map((row) => row[1]),
          [
            "current posting-v7 (update not applied); posting-v8 published with another document; accounts that accepted posting-v8: 0",
            "posting-v8 is published with another document",
          ]
        );
        fails(step.sql, "55000", /posting-v8 is already published with a different document/);
        replica("delete from private.posting_terms_versions where version='posting-v8';");
        // Another current version.
        q("update private.posting_terms_current set version='posting-v5' where singleton;");
        fails(step.sql, "55000", /current posting terms are posting-v5, expected posting-v7/);
        assert.equal(preflight().length, 2);
        q("update private.posting_terms_current set version='posting-v7' where singleton;");
        // The social share update (its list of versions) is missing.
        q(`alter function ${SHARE_RULE} rename to social_share_terms_versions_hidden;`);
        fails(step.sql, "55000", /apply 20261205214500_post_social_share_choice.sql first/);
        assert.equal(preflight().length, 2);
        q(
          "alter function internal.social_share_terms_versions_hidden() rename to social_share_terms_versions;"
        );
        assert.deepEqual(currentTerms(), V7);
        assert.equal(v8Rows(), "");
      }
    );

    // ----------------------------------------------------------- apply
    const before = fingerprint();
    applySteps(database, [step]);
    await check("the update publishes posting-v8 and makes it current, changing no schema", () => {
      assert.deepEqual(currentTerms(), V8);
      assert.equal(v8Rows(), V8.document_hash);
      assert.equal(fingerprint(), before, "the update changes no schema");
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v8 (update already applied); posting-v8 published; accounts that accepted posting-v8: 0"
        )
      );
      // Published terms are immutable.
      fails(
        `update private.posting_terms_versions set document_hash='${"B".repeat(43)}' where version='posting-v8';`,
        "23514"
      );
    });

    await check("once posting-v8 is current, social media sharing is offered", () => {
      assert.ok(WITH_SHARE_SECTION.includes("posting-v8"), WITH_SHARE_SECTION.join(","));
      assert.deepEqual(
        json(
          "select to_jsonb(array(select unnest(internal.social_share_terms_versions()) order by 1));"
        ),
        WITH_SHARE_SECTION.filter((version) => version <= "posting-v8")
      );
      assert.equal(
        json(member(early, "select api.list_my_post_social_share_choices();")).available,
        true
      );
    });

    await check("members accept posting-v8 once; posting-v7 acceptance does not carry over", () => {
      const asked = json(member(early, "select api.get_owner_posting_terms();"));
      assert.equal(asked.version, "posting-v8");
      assert.equal(asked.document_hash, V8.document_hash);
      assert.equal(asked.accepted_at, null);
      fails(accept(early, V7), "PT409", /posting terms changed/);
      const accepted = json(accept(early, V8));
      assert.equal(accepted.version, "posting-v8");
      assert.notEqual(accepted.accepted_at, null);
      assert.match(preflight()[0][1], /accounts that accepted posting-v8: 1$/);
    });

    await check("a new payment records posting-v8 with its cooling-off consent", () => {
      const buyer = world.verified("terms-v8-buyer", admin);
      const paid = ozowPurchase(kit, buyer, P30, 1);
      assert.equal(
        q(
          `select snapshot->'cooling_off_consent'->>'terms_version' from private.payments where id='${paid}';`
        ),
        "posting-v8"
      );
    });

    // -------------------------------------------------------- rollback
    await check(
      "the rollback makes posting-v7 current; re-applying makes posting-v8 current",
      () => {
        applySteps(database, [{ label: `${UPDATE} rollback`, sql: kit.rollbackSql }]);
        assert.deepEqual(currentTerms(), V7);
        assert.equal(v8Rows(), V8.document_hash, "the posting-v8 row stays (immutable)");
        assert.equal(fingerprint(), before);
        assert.deepEqual(
          preflight(),
          summary(
            "current posting-v7 (update not applied); posting-v8 published; accounts that accepted posting-v8: 1"
          )
        );
        fails(kit.rollbackSql, "55000", /posting-v8 is not the current posting terms/);
        applySteps(database, [step]);
        applySteps(database, [step]);
        assert.deepEqual(currentTerms(), V8);
        assert.equal(v8Rows(), V8.document_hash);
        assert.equal(fingerprint(), before);
        // The member's earlier acceptance of posting-v8 still counts.
        assert.notEqual(
          json(member(early, "select api.get_owner_posting_terms();")).accepted_at,
          null
        );
      }
    );

    const later = steps.slice(index + 1);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep posting-v8 published", () => {
        assert.equal(v8Rows(), V8.document_hash);
        assert.equal(currentTerms().version, CATALOGUE.active_version);
      });
    }
  }
);
