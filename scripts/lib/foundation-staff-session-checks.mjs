import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Synthetic local proof that every staff role needs a verified authenticator
// app and a TOTP verification within 12 hours for any staff action, and within
// 15 minutes for sensitive ones. Aging moves the time of the authenticator
// code in the session's claims (as GoTrue reports it in amr).
export async function testStaffSessionPolicy(world) {
  const { rpc, sql, record, stage } = world;
  stage("staff session policy real TOTP staff");
  const age = async (user, interval) => {
    const [amount, unit] = interval.split(" ");
    user.totpAt = Math.floor(Date.now() / 1000) - Number(amount) * (unit === "hours" ? 3600 : 60);
  };
  const staff = {};
  for (const role of ["moderator", "governor", "admin"]) {
    const user = await world.createStaff("session-policy-" + role, role);
    staff[role] = user;
  }
  // Routine (no recent-MFA flag) and sensitive commands per role. Sensitive
  // probes target a random id: success is a not-found refusal after authority.
  const routine = {
    moderator: () => rpc("my_queue_claims", {}, staff.moderator.token),
    governor: () => rpc("my_queue_claims", {}, staff.governor.token),
    admin: () => rpc("staff_cost_overview", {}, staff.admin.token),
  };
  const sensitive = () =>
    rpc("acknowledge_cost_alarm", { p_alarm_id: randomUUID() }, staff.admin.token);
  for (const role of Object.keys(routine)) assert.equal((await routine[role]()).status, 200, role);
  const fresh = await sensitive();
  assert.notEqual(fresh.status, 403);
  record("staff-session-fresh-totp-routine-and-sensitive-authority");

  stage("staff session policy aged TOTP");
  for (const role of Object.keys(routine)) await age(staff[role], "11 hours");
  for (const role of Object.keys(routine)) assert.equal((await routine[role]()).status, 200, role);
  const stale = await sensitive();
  assert.equal(stale.status, 403);
  assert.equal(stale.data.message, "recent second-factor verification required");
  for (const role of Object.keys(routine)) await age(staff[role], "13 hours");
  for (const role of Object.keys(routine)) {
    const expired = await routine[role]();
    assert.equal(expired.status, 403, role);
    assert.equal(expired.data.message, "staff second-factor verification expired", role);
  }
  record("staff-session-every-role-totp-expires-after-12-hours-sensitive-after-15-minutes");

  stage("staff session policy authenticator removal");
  // A fresh TOTP verification restores authority without a new sign-in.
  for (const role of Object.keys(routine)) {
    delete staff[role].totpAt;
    assert.equal((await routine[role]()).status, 200, role);
  }
  // A live AAL2 session whose account has no verified TOTP factor (factor
  // unverified, or a non-TOTP factor type) grants nothing.
  const governor = staff.governor;
  const factorRow = (set) =>
    sql(
      "with changed as (update auth.mfa_factors set " +
        set +
        " where user_id='" +
        governor.id +
        "' returning 1) select count(*) from changed;"
    );
  for (const set of ["status='unverified'", "factor_type='phone'"]) {
    assert.equal(factorRow(set), "1");
    try {
      const denied = await rpc("my_queue_claims", {}, governor.token);
      assert.equal(denied.status, 403);
      assert.equal(denied.data.message, "verified authenticator app required");
    } finally {
      assert.equal(factorRow("status='verified',factor_type='totp'"), "1");
    }
  }
  assert.equal((await rpc("my_queue_claims", {}, governor.token)).status, 200);
  // Removing the authenticator (as Auth does on unenrolment) also ends staff
  // authority.
  const moderator = staff.moderator;
  sql("delete from auth.mfa_factors where user_id='" + moderator.id + "';");
  assert.equal(
    sql("select count(*) from auth.mfa_factors where user_id='" + moderator.id + "';"),
    "0"
  );
  assert.equal((await rpc("my_queue_claims", {}, moderator.token)).status, 403);
  record("staff-session-aal2-token-without-verified-authenticator-grants-nothing");
}
