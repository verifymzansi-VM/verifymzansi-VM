#!/usr/bin/env node
// Behaviour checks for 20261123225900_posting_terms_v6.sql (launch checklist
// item 27): posting-v6 is published with its catalogue hash and made current
// in one step; members accept it once; new payments record it; the preflight
// is read only; the rollback makes posting-v5 current again; re-applying is
// harmless; and the update refuses a different posting-v6 document, a current
// version other than posting-v5 and a database without the written notice
// before a long term ends.
//
// Replays database/foundation (prelude, candidate.sql, every update before
// this one) into the throwaway, network-less Postgres 17 container of the SQL
// lint gate. Members act as `authenticated` with synthetic claims and a live
// session row; the website's server as `service_role`. The only stand-in is
// internal.current_verified_identity (the member's current accepted fact).
//
//   node --import tsx scripts/test-foundation-posting-terms-v6.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow, a bank or an email provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { assertReadOnlyPreflight, openAreaWorld } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  P30,
  ozowPurchase,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { createTrustedPostingFixture } from "./lib/foundation-trusted-posting-fixture.mjs";

const UPDATE = "20261123225900_posting_terms_v6.sql";
const CATALOGUE = JSON.parse(readFileSync("src/lib/legal/terms-documents/catalogue.json", "utf8"));
const V5 = { version: "posting-v5", document_hash: CATALOGUE.versions["posting-v5"] };
const V6 = { version: "posting-v6", document_hash: CATALOGUE.versions["posting-v6"] };

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "terms-v6", title: "Posting terms v6" },
  async ({ database, check, current, kit, world, admin }) => {
    const { q, json, fails, member, preflight, fingerprint, step, steps, index } = kit;
    const currentTerms = () =>
      json(`select jsonb_build_object('version',c.version,'document_hash',v.document_hash)
        from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
        where c.singleton;`);
    const v6Rows = () =>
      q(
        "select coalesce(string_agg(document_hash, ','), '') from private.posting_terms_versions where version='posting-v6';"
      );
    const accept = (owner, terms) =>
      member(
        owner,
        `select api.accept_posting_terms('${terms.version}','${terms.document_hash}');`
      );
    const summary = (detail) => [["summary", detail]];

    // ---------------------------------------------------------- before
    const early = world.verified("terms-v6-early", admin);
    await check("before: posting-v5 is current and posting-v6 is not published", () => {
      assert.ok(
        ["posting-v6", "posting-v7", "posting-v8", "posting-v9"].includes(CATALOGUE.active_version)
      );
      assert.match(V6.document_hash, /^[A-Za-z0-9_-]{43}$/);
      assert.ok(step.sql.includes(`values('posting-v6','${V6.document_hash}')`));
      assert.deepEqual(currentTerms(), V5);
      assert.equal(v6Rows(), "");
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v5 (update not applied); posting-v6 not published; accounts that accepted posting-v6: 0"
        )
      );
      assertReadOnlyPreflight(database, kit.preflightSql);
      assert.equal(json(accept(early, V5)).version, "posting-v5");
    });

    await check(
      "the update refuses a different posting-v6, another current version or no notice",
      () => {
        // A posting-v6 row with another document (the guard trigger is bypassed
        // to plant it and to remove it again).
        q(`select set_config('session_replication_role','replica',false);
        insert into private.posting_terms_versions(version,document_hash) values('posting-v6','${"A".repeat(43)}');
        select set_config('session_replication_role','origin',false);`);
        assert.deepEqual(
          preflight().map((row) => row[1]),
          [
            "current posting-v5 (update not applied); posting-v6 published with another document; accounts that accepted posting-v6: 0",
            "posting-v6 is published with another document",
          ]
        );
        fails(step.sql, "55000", /posting-v6 is already published with a different document/);
        q(`select set_config('session_replication_role','replica',false);
        delete from private.posting_terms_versions where version='posting-v6';
        select set_config('session_replication_role','origin',false);`);
        // Another current version.
        q("update private.posting_terms_current set version='posting-v4' where singleton;");
        fails(step.sql, "55000", /current posting terms are posting-v4, expected posting-v5/);
        assert.equal(preflight().length, 2);
        q("update private.posting_terms_current set version='posting-v5' where singleton;");
        // The written notice before a long term ends is missing.
        q(
          "alter function internal.queue_term_ending_notices(integer) rename to queue_term_ending_notices_hidden;"
        );
        fails(step.sql, "55000", /apply 20261122111209_term_ending_notice.sql first/);
        assert.equal(preflight().length, 2);
        q(
          "alter function internal.queue_term_ending_notices_hidden(integer) rename to queue_term_ending_notices;"
        );
        assert.deepEqual(currentTerms(), V5);
        assert.equal(v6Rows(), "");
      }
    );

    // ----------------------------------------------------------- apply
    const before = fingerprint();
    applySteps(database, [step]);
    await check("the update publishes posting-v6 and makes it current, changing no schema", () => {
      assert.deepEqual(currentTerms(), V6);
      assert.equal(v6Rows(), V6.document_hash);
      assert.equal(fingerprint(), before, "the update changes no schema");
      assert.deepEqual(
        preflight(),
        summary(
          "current posting-v6 (update already applied); posting-v6 published; accounts that accepted posting-v6: 0"
        )
      );
      // Published terms are immutable.
      fails(
        `update private.posting_terms_versions set document_hash='${"B".repeat(43)}' where version='posting-v6';`,
        "23514"
      );
    });

    await check("members accept posting-v6 once; posting-v5 acceptance does not carry over", () => {
      const asked = json(member(early, "select api.get_owner_posting_terms();"));
      assert.equal(asked.version, "posting-v6");
      assert.equal(asked.document_hash, V6.document_hash);
      assert.equal(asked.accepted_at, null);
      fails(accept(early, V5), "PT409", /posting terms changed/);
      const accepted = json(accept(early, V6));
      assert.equal(accepted.version, "posting-v6");
      assert.notEqual(accepted.accepted_at, null);
      assert.match(preflight()[0][1], /accounts that accepted posting-v6: 1$/);
    });

    await check("a new payment records posting-v6 with its cooling-off consent", () => {
      const buyer = world.verified("terms-v6-buyer", admin);
      const paid = ozowPurchase(kit, buyer, P30, 1);
      assert.equal(
        q(
          `select snapshot->'cooling_off_consent'->>'terms_version' from private.payments where id='${paid}';`
        ),
        "posting-v6"
      );
    });

    // -------------------------------------------------------- rollback
    await check(
      "the rollback makes posting-v5 current; re-applying makes posting-v6 current",
      () => {
        applySteps(database, [{ label: `${UPDATE} rollback`, sql: kit.rollbackSql }]);
        assert.deepEqual(currentTerms(), V5);
        assert.equal(v6Rows(), V6.document_hash, "the posting-v6 row stays (immutable)");
        assert.equal(fingerprint(), before);
        assert.deepEqual(
          preflight(),
          summary(
            "current posting-v5 (update not applied); posting-v6 published; accounts that accepted posting-v6: 1"
          )
        );
        fails(kit.rollbackSql, "55000", /posting-v6 is not the current posting terms/);
        applySteps(database, [step]);
        applySteps(database, [step]);
        assert.deepEqual(currentTerms(), V6);
        assert.equal(v6Rows(), V6.document_hash);
        assert.equal(fingerprint(), before);
        // The member's earlier acceptance of posting-v6 still counts.
        assert.notEqual(
          json(member(early, "select api.get_owner_posting_terms();")).accepted_at,
          null
        );
      }
    );

    const later = steps.slice(index + 1);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep posting-v6 published", () => {
        assert.equal(v6Rows(), V6.document_hash);
        assert.equal(currentTerms().version, CATALOGUE.active_version);
      });
    }

    // A consent that waits behind a change is decided on what holds once the
    // change commits (launch checklist item 97), on the replayed schema
    // through the production command as PostgREST calls it.
    const area = await openAreaWorld(
      database,
      { passed: [], current },
      { createTrustedPostingFixture }
    );
    try {
      for (const change of ["terms publish", "session end"])
        await check(`a consent waiting on a ${change} is refused and records nothing`, () =>
          consentWaitRace(area, change)
        );
    } finally {
      area.close();
    }
  }
);

/**
 * A member's consent (api.accept_posting_terms) is held behind a second
 * connection that publishes new posting terms, or that only holds the current
 * terms while the member's session ends. When the second connection commits,
 * the waiting consent is refused (409 posting_terms_changed, or 403 for the
 * ended session) and no acceptance is recorded.
 */
async function consentWaitRace(area, change) {
  const { rpc, call, sql, createUser, controlledSql, awaitQueuedRpc } = area;
  const member = await createUser(`terms-wait-${change.replace(" ", "-")}`, {
    postingTerms: false,
  });
  const terms = await call("get_current_posting_terms", {}, member);
  const current = sql("select version from private.posting_terms_current;");
  const next = `posting-wait-${randomBytes(4).toString("hex")}`;
  sql(
    `insert into private.posting_terms_versions(version,document_hash) values('${next}','${randomBytes(32).toString("base64url").slice(0, 43)}');`
  );
  const notAfter = sql(
    `select coalesce(not_after::text,'') from auth.sessions where id='${member.session}';`
  );
  const blocker = controlledSql(
    "begin; set local idle_in_transaction_session_timeout='30s'; " +
      (change === "terms publish"
        ? `update private.posting_terms_current set version='${next}';`
        : "select singleton from private.posting_terms_current for update;") +
      "select 'EVIDENCE_LOCK_HELD:'||pg_backend_pid();",
    { hold: true }
  );
  let pending;
  try {
    await blocker.barrier;
    pending = rpc(
      "accept_posting_terms",
      { p_version: terms.version, p_document_hash: terms.document_hash },
      member
    );
    await awaitQueuedRpc("accept_posting_terms");
    assert.ok(
      Number(
        sql(
          `select count(*) from pg_stat_activity where wait_event_type='Lock' and query like '%accept_posting_terms%' and ${blocker.backendPid}=any(pg_blocking_pids(pid));`
        )
      ) > 0,
      "the consent waits on the second connection"
    );
    if (change === "session end")
      sql(
        `update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id='${member.session}';`
      );
    blocker.release();
    assert.equal(await blocker.done, 0);
    const result = await pending;
    if (change === "terms publish") {
      assert.equal(result.status, 409, JSON.stringify(result.data));
      assert.equal(result.data.details, "posting_terms_changed");
    } else {
      assert.equal(result.status, 403, JSON.stringify(result.data));
      assert.equal(result.data.code, "42501");
    }
    assert.equal(
      sql(`select count(*) from private.posting_terms_acceptances where owner_id='${member.id}';`),
      "0"
    );
  } finally {
    blocker.close();
    await blocker.done;
    await pending;
    sql(
      `update auth.sessions set not_after=${notAfter ? `'${notAfter}'` : "null"} where id='${member.session}';
       update private.posting_terms_current set version='${current}';`
    );
  }
}
