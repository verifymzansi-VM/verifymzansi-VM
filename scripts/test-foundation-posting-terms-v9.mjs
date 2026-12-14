#!/usr/bin/env node
// Behaviour checks for 20261214100500_posting_terms_v9.sql: posting-v9 (SA
// ID-only verification and Viewed by VerifyMzansi badges) is published with
// its catalogue hash, added to internal.social_share_terms_versions(), and
// made current in one step; members accept it once; new payments record it;
// the preflight is read only; the rollback makes posting-v8 current again and
// restores the previous function body; re-applying is harmless; and the update
// refuses a different posting-v9 document, a current version other than
// posting-v8 and a database without the social share update.
//
//   node --import tsx scripts/test-foundation-posting-terms-v9.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertReadOnlyPreflight } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  P30,
  ozowPurchase,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261214100500_posting_terms_v9.sql";
const CATALOGUE = JSON.parse(readFileSync("src/lib/legal/terms-documents/catalogue.json", "utf8"));
const V8 = { version: "posting-v8", document_hash: CATALOGUE.versions["posting-v8"] };
const V9 = { version: "posting-v9", document_hash: CATALOGUE.versions["posting-v9"] };
const SHARE_RULE = "internal.social_share_terms_versions()";
const WITH_SHARE_SECTION = Object.keys(CATALOGUE.versions)
  .filter((version) =>
    JSON.parse(readFileSync(`src/lib/legal/terms-documents/${version}.json`, "utf8")).sections.some(
      (section) => section.id === "social-share"
    )
  )
  .sort();

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "terms-v9", title: "Posting terms v9" },
  async ({ database, check, kit, world, admin }) => {
    const { q, json, fails, member, preflight, fingerprint, step, steps, index } = kit;
    const currentTerms = () =>
      json(`select jsonb_build_object('version',c.version,'document_hash',v.document_hash)
        from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
        where c.singleton;`);
    const v9Rows = () =>
      q(
        "select coalesce(string_agg(document_hash, ','), '') from private.posting_terms_versions where version='posting-v9';"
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
    const early = world.verified("terms-v9-early", admin);
    await check("before: posting-v8 is current and posting-v9 is not published", () => {
      assert.equal(CATALOGUE.active_version, "posting-v9");
      assert.match(V9.document_hash, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(step.sql.includes(`values('posting-v9','${V9.document_hash}')`));
      assert.deepEqual(currentTerms(), V8);
      assert.equal(v9Rows(), "");
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v8 (update not applied); posting-v9 not published; accounts that accepted posting-v9: 0"
        )
      );
      assertReadOnlyPreflight(database, kit.preflightSql);
      assert.equal(json(accept(early, V8)).version, "posting-v8");
    });

    await check(
      "the update refuses a different posting-v9, another current version or no social share update",
      () => {
        replica(
          `insert into private.posting_terms_versions(version,document_hash) values('posting-v9','${"A".repeat(43)}');`
        );
        assert.deepEqual(
          preflight().map((row) => row[1]),
          [
            "current posting-v8 (update not applied); posting-v9 published with another document; accounts that accepted posting-v9: 0",
            "posting-v9 is published with another document",
          ]
        );
        fails(step.sql, "55000", /posting-v9 is already published with a different document/);
        replica("delete from private.posting_terms_versions where version='posting-v9';");
        q("update private.posting_terms_current set version='posting-v7' where singleton;");
        fails(step.sql, "55000", /current posting terms are posting-v7, expected posting-v8/);
        assert.equal(preflight().length, 2);
        q("update private.posting_terms_current set version='posting-v8' where singleton;");
        q(`alter function ${SHARE_RULE} rename to social_share_terms_versions_hidden;`);
        fails(step.sql, "55000", /apply 20261205214500_post_social_share_choice.sql first/);
        assert.equal(preflight().length, 2);
        q(
          "alter function internal.social_share_terms_versions_hidden() rename to social_share_terms_versions;"
        );
        assert.deepEqual(currentTerms(), V8);
        assert.equal(v9Rows(), "");
      }
    );

    // ----------------------------------------------------------- apply
    const before = fingerprint();
    applySteps(database, [step]);
    const appliedFingerprint = fingerprint();
    await check("the update publishes posting-v9 and makes it current", () => {
      assert.deepEqual(currentTerms(), V9);
      assert.equal(v9Rows(), V9.document_hash);
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v9 (update already applied); posting-v9 published; accounts that accepted posting-v9: 0"
        )
      );
      fails(
        `update private.posting_terms_versions set document_hash='${"B".repeat(43)}' where version='posting-v9';`,
        "23514"
      );
    });

    await check("once posting-v9 is current, social media sharing stays offered", () => {
      assert.ok(WITH_SHARE_SECTION.includes("posting-v9"), WITH_SHARE_SECTION.join(","));
      assert.deepEqual(
        json(
          "select to_jsonb(array(select unnest(internal.social_share_terms_versions()) order by 1));"
        ),
        WITH_SHARE_SECTION
      );
      assert.equal(
        json(member(early, "select api.list_my_post_social_share_choices();")).available,
        true
      );
    });

    await check("members accept posting-v9 once; posting-v8 acceptance does not carry over", () => {
      const asked = json(member(early, "select api.get_owner_posting_terms();"));
      assert.equal(asked.version, "posting-v9");
      assert.equal(asked.document_hash, V9.document_hash);
      assert.equal(asked.accepted_at, null);
      fails(accept(early, V8), "PT409", /posting terms changed/);
      const accepted = json(accept(early, V9));
      assert.equal(accepted.version, "posting-v9");
      assert.notEqual(accepted.accepted_at, null);
      assert.match(preflight()[0][1], /accounts that accepted posting-v9: 1$/);
    });

    await check("a new payment records posting-v9 with its cooling-off consent", () => {
      const buyer = world.verified("terms-v9-buyer", admin);
      const paid = ozowPurchase(kit, buyer, P30, 1);
      assert.equal(
        q(
          `select snapshot->'cooling_off_consent'->>'terms_version' from private.payments where id='${paid}';`
        ),
        "posting-v9"
      );
    });

    // -------------------------------------------------------- rollback
    await check(
      "the rollback makes posting-v8 current; re-applying makes posting-v9 current",
      () => {
        applySteps(database, [{ label: `${UPDATE} rollback`, sql: kit.rollbackSql }]);
        assert.deepEqual(currentTerms(), V8);
        assert.equal(v9Rows(), V9.document_hash, "the posting-v9 row stays (immutable)");
        assert.equal(fingerprint(), before);
        assert.deepEqual(
          preflight(),
          summary(
            "current posting-v8 (update not applied); posting-v9 published; accounts that accepted posting-v9: 1"
          )
        );
        fails(kit.rollbackSql, "55000", /posting-v9 is not the current posting terms/);
        applySteps(database, [step]);
        applySteps(database, [step]);
        assert.deepEqual(currentTerms(), V9);
        assert.equal(v9Rows(), V9.document_hash);
        assert.equal(fingerprint(), appliedFingerprint);
        assert.notEqual(
          json(member(early, "select api.get_owner_posting_terms();")).accepted_at,
          null
        );
      }
    );

    const later = steps.slice(index + 1);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep posting-v9 published", () => {
        assert.equal(v9Rows(), V9.document_hash);
        assert.equal(currentTerms().version, CATALOGUE.active_version);
      });
    }
  }
);
