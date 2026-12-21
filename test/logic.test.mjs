import { test } from "node:test";
import assert from "node:assert/strict";
import { templateParts, varCount, fillTemplate, valueProblems, isPromotional, promoWindowOpen, indiaTime, smsParts, explainStatus } from "../shared/dlt.js";
import { parseCsv, toRecords, guessPhoneColumn, toCsv, detectSeparator } from "../shared/csv.js";
import { planBulk } from "../shared/bulk.js";
import { badgeText } from "../shared/store.js";

const T = "Hello {#var#}, This is a {#var#} message from spring edge.";

test("template parts and fill", () => {
  assert.deepEqual(templateParts(T), ["Hello ", ", This is a ", " message from spring edge."]);
  assert.equal(varCount(T), 2);
  assert.equal(varCount("No variables here"), 0);
  assert.equal(fillTemplate(T, ["Asha", "test"]), "Hello Asha, This is a test message from spring edge.");
  assert.equal(fillTemplate(T, ["Asha"]), "Hello Asha, This is a  message from spring edge.");
});

test("value problems", () => {
  assert.deepEqual(valueProblems(T, ["Asha", "test"]), []);
  assert.match(valueProblems(T, ["Asha", " "])[0], /blank 2 is empty/);
  assert.match(valueProblems(T, ["a\nb", "x"])[0], /line break/);
  assert.match(valueProblems(T, ["x".repeat(31), "x"])[0], /30 characters/);
});

test("promotional window in India time", () => {
  assert.equal(isPromotional({ type: "Promotional" }), true);
  assert.equal(isPromotional({ type: "Transactional" }), false);
  // 03:30 UTC = 09:00 IST open; 15:29 UTC = 20:59 IST open; 15:30 UTC = 21:00 IST closed; 03:29 UTC = 08:59 closed.
  assert.equal(promoWindowOpen(new Date("2026-12-06T03:30:00Z")), true);
  assert.equal(promoWindowOpen(new Date("2026-12-06T15:29:00Z")), true);
  assert.equal(promoWindowOpen(new Date("2026-12-06T15:30:00Z")), false);
  assert.equal(promoWindowOpen(new Date("2026-12-06T03:29:00Z")), false);
  assert.deepEqual(indiaTime(new Date("2026-12-06T20:00:00Z")), { hour: 1, minute: 30 });
});

test("sms parts", () => {
  assert.equal(smsParts("", false), 0);
  assert.equal(smsParts("a".repeat(160), false), 1);
  assert.equal(smsParts("a".repeat(161), false), 2);
  assert.equal(smsParts("क".repeat(70), true), 1);
  assert.equal(smsParts("क".repeat(71), true), 2);
  assert.equal(explainStatus("DELIVRD"), "Delivered");
  assert.equal(explainStatus("WHATEVER"), "WHATEVER");
});

test("csv parse: quotes, CRLF, BOM, semicolon", () => {
  const rows = parseCsv('﻿Name,Mobile,Note\r\n"Rao, K",98765 43210,"said ""hi"""\r\n\r\nAsha,9811122233,\n');
  assert.deepEqual(rows, [["Name", "Mobile", "Note"], ["Rao, K", "98765 43210", 'said "hi"'], ["Asha", "9811122233", ""]]);
  assert.equal(detectSeparator("a;b;c\n1;2;3"), ";");
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
});

test("records, duplicate headers, phone column guess", () => {
  const { columns, records } = toRecords([["Name", "Name", ""], ["a", "b", "9876543210"]]);
  assert.deepEqual(columns, ["Name", "Name (2)", "Column 3"]);
  assert.equal(records[0]["Column 3"], "9876543210");
  assert.equal(guessPhoneColumn(["Name", "Mobile No"], []), "Mobile No");
  const recs = [{ A: "x", B: "9876543210" }, { A: "y", B: "+91 98111 22233" }, { A: "z", B: "9811122234" }];
  assert.equal(guessPhoneColumn(["A", "B"], recs), "B");
});

test("csv out is Excel-safe", () => {
  const out = toCsv([["a", "=HYPERLINK(1)", "+919876543210", 'x,"y"']]);
  assert.equal(out, '﻿a,\'=HYPERLINK(1),+919876543210,"x,""y"""\r\n');
});

test("bulk plan: checks, repeats, credits", () => {
  const records = [
    { Name: "Asha", Mobile: "9876543210" },
    { Name: "Ravi", Mobile: "12345" },
    { Name: "", Mobile: "9811122233" },
    { Name: "Asha", Mobile: "+91 98765-43210" },
    { Name: "Meena", Mobile: "09811122244" },
  ];
  const p = planBulk(T, records, { phone: "Mobile", vars: [{ column: "Name" }, { text: "test" }] });
  assert.equal(p.rows[0].to, "919876543210");
  assert.equal(p.rows[0].message, "Hello Asha, This is a test message from spring edge.");
  assert.equal(p.rows[0].n, 2);
  assert.deepEqual(p.rows[1].problems, ["invalid mobile number"]);
  assert.match(p.rows[2].problems[0], /blank 1 is empty/);
  assert.equal(p.rows[3].duplicate, true);
  assert.equal(p.rows[4].to, "919811122244");
  assert.equal(p.ok, 2);
  assert.equal(p.bad, 2);
  assert.equal(p.duplicates, 1);
  assert.equal(p.credits, 2);
});

test("badge text", () => {
  assert.equal(badgeText(101), "101");
  assert.equal(badgeText(12500), "12k");
  assert.equal(badgeText(2500000), "2M");
  assert.equal(badgeText("x"), "");
});

import { splitNumberEntries, normalisePhone } from "../shared/phone.js";
import { friendlyError } from "../shared/api.js";

test("quick-send number entries", () => {
  assert.deepEqual(splitNumberEntries("98765 43210"), ["98765 43210"]);
  assert.deepEqual(splitNumberEntries("+91 98765 43210"), ["+91 98765 43210"]);
  assert.deepEqual(splitNumberEntries("9811122233 9811122244"), ["9811122233", "9811122244"]);
  assert.deepEqual(splitNumberEntries("9811122233\n9811122244\r\n98111 22255"), ["9811122233", "9811122244", "98111 22255"]);
  assert.deepEqual(splitNumberEntries("9811122233, 12345"), ["9811122233", "12345"]);
  assert.deepEqual(splitNumberEntries("9811122233 12345"), ["9811122233 12345"]); // not all pieces valid: kept whole, reported as bad
  assert.deepEqual(splitNumberEntries(" , ;\n"), []);
  assert.equal(splitNumberEntries("98765 43210 98111 22233").every((e) => normalisePhone(e)), false); // ambiguous spacing is reported, not guessed
});

test("friendly errors", () => {
  assert.match(friendlyError("Insufficent funds"), /Not enough SpringEdge credits/);
  assert.match(friendlyError("Invalid Template Match"), /approved template/);
  assert.match(friendlyError("web/get_headers: Invalid Credentials or Inactive Account"), /refused the API key.*Settings/);
  assert.match(friendlyError("status/credit: network error: Failed to fetch"), /Could not reach SpringEdge/);
  assert.match(friendlyError("HTTP 429 slow down"), /slow down/);
  assert.match(friendlyError("HTTP 502 bad gateway", { ambiguous: true }), /may have gone out/);
  assert.match(friendlyError("Invalid Sender ID"), /sender ID/);
  assert.equal(friendlyError("Something new"), "Something new");
  assert.match(friendlyError("status/credit: HTTP 503 down"), /did not answer as expected \(HTTP 503 down\)/);
  assert.equal(friendlyError(undefined), "Unknown error from SpringEdge.");
});
