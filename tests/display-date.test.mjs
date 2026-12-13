import test from "node:test";
import assert from "node:assert/strict";
import { formatDMY, formatDMYWeekday } from "../src/lib/displayDate.js";

test("DD-MMM-YYYY with fixed month names, including September", () => {
  assert.equal(formatDMY("2026-12-13"), "13-Dec-2026");
  assert.equal(formatDMY("2026-09-05"), "05-Sep-2026"); // never "Sept"
  assert.equal(formatDMY("2027-01-01"), "01-Jan-2027");
  const all = Array.from({ length: 12 }, (_, i) => formatDMY(`2026-${String(i + 1).padStart(2, "0")}-15`).slice(3, 6));
  assert.deepEqual(all, ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
});
test("weekday form", () => {
  assert.equal(formatDMYWeekday("2027-01-04"), "Mon, 04-Jan-2027");
  assert.equal(formatDMYWeekday("2026-12-13"), "Sun, 13-Dec-2026");
  assert.equal(formatDMYWeekday("2028-02-29"), "Tue, 29-Feb-2028");
});
test("timestamps show their Singapore day", () => {
  assert.equal(formatDMY("2026-12-31T17:00:00Z"), "01-Jan-2027"); // already 1 Jan in Singapore
  assert.equal(formatDMY("2026-12-31T15:59:00+00:00"), "31-Dec-2026");
  assert.equal(formatDMY("2026-12-03T05:00:00+08:00"), "03-Dec-2026");
  assert.equal(formatDMY("2026-12-03T23:30:00-05:00"), "04-Dec-2026");
  assert.equal(formatDMY(Date.UTC(2026, 11, 31, 17, 0, 0)), "01-Jan-2027");
  assert.equal(formatDMY("2026-12-13T10:00:00"), "13-Dec-2026"); // no zone: the day as written
  assert.equal(formatDMY("2026-12-13 10:00:00+00"), "13-Dec-2026");
});
test("a Date object shows the calendar day it holds", () => {
  assert.equal(formatDMY(new Date(2026, 11, 13)), "13-Dec-2026");
});
test("empty, null, undefined and invalid values return '' and never throw", () => {
  for (const v of [null, undefined, "", "   ", "abc", "2026-13-01", "2026-02-30", "2026-00-10", "2026-1-5", NaN, Infinity, {}, [], true, new Date("nope"), "2026-12-ZZ"]) {
    assert.doesNotThrow(() => formatDMY(v));
    assert.equal(formatDMY(v), "", String(v));
    assert.doesNotThrow(() => formatDMYWeekday(v));
    assert.equal(formatDMYWeekday(v), "");
  }
  assert.equal(formatDMY(), "");
});

import { normalizeSearch } from "../src/lib/displayDate.js";
test("search treats spaces and dashes alike", () => {
  const label = normalizeSearch(formatDMY("2026-12-13")); // "13 dec 2026"
  for (const q of ["13 dec", "13-dec", "13 Dec 2026", "13-Dec-2026", "  13  dec  ", "dec-2026", "2026"]) {
    assert.ok(label.includes(normalizeSearch(q)), q);
  }
  assert.ok(!label.includes(normalizeSearch("14 dec")));
  assert.ok(normalizeSearch("2026-12-13").includes(normalizeSearch("2026-12")));
  assert.equal(normalizeSearch("Chen-Jun  Qi"), "chen jun qi");
  for (const v of [null, undefined, "", {}, 5]) assert.doesNotThrow(() => normalizeSearch(v));
  assert.equal(normalizeSearch(null), "");
});
