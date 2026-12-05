// Pure helpers of the data-volume test (scripts/data-volume-test.mjs): read
// and check the journey budgets, turn the planning figures into row counts,
// and judge measured times against the budgets. No database here, so the
// tooling test (scripts/data-volume.test.mjs) runs in milliseconds.
import { readFileSync } from "node:fs";

export const BUDGETS_FILE = "docs/testing/journey-budgets.json";
const DAYS_PER_MONTH = 365 / 12;

export function loadBudgets(file = BUDGETS_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

/** Problems with the budget file's shape (an empty list when it is well formed). */
export function budgetProblems(data) {
  const problems = [];
  const figures = data?.planningFigures;
  if (!positive(figures?.multiplier)) problems.push("planningFigures.multiplier must be > 0");
  if (!positive(figures?.signupsPerDay)) problems.push("planningFigures.signupsPerDay must be > 0");
  const stages = figures?.stages;
  if (!Array.isArray(stages) || stages.length < 2) problems.push("planningFigures.stages needs 2+");
  else
    stages.forEach((stage, index) => {
      if (!(stage.month >= 0) || (index > 0 && stage.month <= stages[index - 1].month))
        problems.push(`stage ${index}: months must start at 0 or more and increase`);
      if (!positive(stage.visitorsPerDay) || !positive(stage.postsPerDay))
        problems.push(`stage ${index}: visitorsPerDay and postsPerDay must be > 0`);
    });
  for (const key of [
    "slotDays",
    "endedPostGraceDays",
    "reviewBacklogDays",
    "enquiriesPerVisitor",
    "photosPerPost",
    "businessShare",
    "busiestOwnerPosts",
    "busiestOwnerEnquiries",
  ])
    if (!positive(data?.assumptions?.[key])) problems.push(`assumptions.${key} must be > 0`);
  for (const kind of ["read", "write"])
    if (!positive(data?.benchmarks?.[kind]?.budgetMs) || !data.benchmarks[kind].source)
      problems.push(`benchmarks.${kind} needs budgetMs and source`);
  const journeys = data?.journeys;
  if (!Array.isArray(journeys) || journeys.length === 0) problems.push("journeys is empty");
  else {
    const seen = new Set();
    for (const journey of journeys) {
      if (!/^[a-z][a-z-]*$/.test(journey.id ?? "")) problems.push(`bad journey id ${journey.id}`);
      if (seen.has(journey.id)) problems.push(`journey ${journey.id} is listed twice`);
      seen.add(journey.id);
      if (!journey.title) problems.push(`journey ${journey.id} has no title`);
      if (!["read", "write"].includes(journey.kind))
        problems.push(`journey ${journey.id}: kind must be read or write`);
      else if (journey.budgetMs !== data.benchmarks?.[journey.kind]?.budgetMs)
        problems.push(`journey ${journey.id}: budgetMs must equal the ${journey.kind} benchmark`);
    }
  }
  return problems;
}

/** Visitors and posts a day on `day` (from launch), straight lines between stages, times the multiplier. */
export function ratesOnDay(figures, day) {
  const month = day / DAYS_PER_MONTH;
  const stages = figures.stages;
  let i = stages.findIndex((stage) => stage.month >= month);
  if (i === -1) i = stages.length - 1;
  const b = stages[Math.max(i, 1)];
  const a = stages[Math.max(i, 1) - 1];
  const t = Math.min(1, Math.max(0, (month - a.month) / (b.month - a.month)));
  const at = (key) => figures.multiplier * (a[key] + t * (b[key] - a[key]));
  return { visitors: at("visitorsPerDay"), posts: at("postsPerDay") };
}

/** Sum of `key` over days [from, to) (from launch). */
function total(figures, key, from, to) {
  let sum = 0;
  for (let day = Math.max(0, from); day < to; day += 1) sum += ratesOnDay(figures, day)[key];
  return sum;
}

/**
 * Rows the database holds `month` months after launch at the multiplied
 * figures. Ended posts are deleted `endedPostGraceDays` after their slot ends
 * (internal.post_lifecycle_clock), and an enquiry goes with its post.
 */
export function volumeAt({ planningFigures: figures, assumptions: a }, month) {
  const day = Math.round(month * DAYS_PER_MONTH);
  const live = total(figures, "posts", day - a.slotDays, day);
  const ended = total(figures, "posts", day - a.slotDays - a.endedPostGraceDays, day - a.slotDays);
  const kept = a.slotDays + a.endedPostGraceDays;
  const rates = ratesOnDay(figures, day);
  const signups = figures.multiplier * figures.signupsPerDay;
  return {
    day,
    members: Math.round(signups * day),
    livePosts: Math.round(live),
    endedPosts: Math.round(ended),
    pendingPosts: Math.round(rates.posts * a.reviewBacklogDays),
    pendingIdChecks: Math.round(signups * a.reviewBacklogDays),
    enquiries: Math.round(a.enquiriesPerVisitor * total(figures, "visitors", day - kept, day)),
    postsEver: Math.round(total(figures, "posts", 0, day)),
  };
}

export function median(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Judges measured commands: `results` is [{ journey, command, rows, ms: [..] }].
 * A command passes when its median time is within its journey's budget.
 * Returns { rows, failures }; an unknown journey is a failure.
 */
export function judge(results, data) {
  const budgets = new Map(data.journeys.map((journey) => [journey.id, journey.budgetMs]));
  const rows = results.map((result) => {
    const budgetMs = budgets.get(result.journey);
    const medianMs = median(result.ms);
    return {
      ...result,
      medianMs,
      maxMs: Math.max(...result.ms),
      budgetMs,
      pass: budgetMs !== undefined && medianMs <= budgetMs,
    };
  });
  return { rows, failures: rows.filter((row) => !row.pass) };
}
