// WhatsApp logic of the extension (shared/wa-core.js) against the SpringEdge WhatsApp mock server.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../mock/server.mjs";
import { makeClient, templateFields, toTemplateValues, planSend, sendPlan, rowsFromCsv, explain } from "../shared/wa-core.js";

let server, base;
before(async () => { server = createServer(); await new Promise((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${server.address().port}/v1`; });
after(() => server.close());
const ctl = (p, b) => fetch(base + p, b ? { method: "POST", body: JSON.stringify(b) } : {}).then((r) => r.json());
const client = () => makeClient({ apiKey: "test-key", phoneNumberId: "PNID-MOCK", wabaId: "WABA-MOCK", baseUrl: base });
const noSleep = async () => {};

test("form fields follow the template", async () => {
  const tpls = await client().listTemplates({ status: "APPROVED" });
  const by = Object.fromEntries(tpls.map((t) => [t.name, t]));
  assert.deepEqual(templateFields(by.order_update).map((f) => f.key), ["body:1", "body:2"]);
  assert.deepEqual(templateFields(by.invoice_ready).map((f) => f.key), ["header:link", "body:1"]);
  assert.deepEqual(templateFields(by.appointment_reminder).map((f) => f.key), ["body:first_name", "body:date"]);
  assert.deepEqual(templateFields(by.otp).map((f) => f.key), ["body:1"], "OTP button is filled from the body by itself");
  assert.deepEqual(templateFields(by.festive_offer).map((f) => f.key), ["header:link", "body:1", "button:0", "button:1"]);
});

test("plan checks every row before sending", async () => {
  const [t] = await client().listTemplates({ name: "order_update" });
  const plan = planSend(t, [
    { phone: "98765 43210", values: { "body:1": "Asha", "body:2": "#1" } },
    { phone: "+91 98765-43210", values: { "body:1": "Asha", "body:2": "#1" } },
    { phone: "12345", values: { "body:1": "A", "body:2": "B" } },
    { phone: "9123456789", values: { "body:1": "Ravi", "body:2": "" } },
  ]);
  assert.equal(plan.ready.length, 1);
  assert.equal(plan.duplicates, 1);
  assert.deepEqual(plan.problems.map((p) => p.row), [3, 4]);
});

test("send: accepted, refused, never twice for the same batch", async () => {
  await ctl("/__mock/reset", {});
  const [t] = await client().listTemplates({ name: "order_update" });
  const plan = planSend(t, [
    { phone: "9876543210", values: { "body:1": "Asha", "body:2": "#1" } },
    { phone: "9999999999", values: { "body:1": "Ravi", "body:2": "#2" } },
  ]);
  const seen = [];
  const r = await sendPlan(client(), t, plan, { batchId: "b1", sleep: noSleep, onResult: (x) => seen.push(x.ok) });
  assert.deepEqual(seen, [true, false]);
  assert.equal(r[1].code, 131026);
  assert.equal((await ctl("/__mock/stats")).sends, 1);
  await sendPlan(client(), t, plan, { batchId: "b1", sleep: noSleep });
  assert.equal((await ctl("/__mock/stats")).sends, 1, "same batch again: nothing new sent");
  const st = await client().getStatus(r[0].messageId);
  assert.equal(st.status, "delivered");
});

test("stops on account-level errors", async () => {
  const bad = makeClient({ apiKey: "sms-only-key", phoneNumberId: "PNID-MOCK", wabaId: "WABA-MOCK", baseUrl: base });
  const [t] = await client().listTemplates({ name: "order_update" });
  const plan = planSend(t, [1, 2, 3].map((i) => ({ phone: `987654321${i}`, values: { "body:1": "A", "body:2": "B" } })));
  const r = await sendPlan(bad, t, plan, { batchId: "b2", sleep: noSleep });
  assert.equal(r.length, 1);
  assert.equal(r[0].code, 190);
  assert.match(r.stopped, /Invalid API key/);
});

test("CSV rows with a PDF header and named values", async () => {
  await ctl("/__mock/reset", {});
  const tpls = await client().listTemplates({ status: "APPROVED" });
  const inv = tpls.find((t) => t.name === "invoice_ready");
  const rows = rowsFromCsv([{ Mobile: "9876543210", Name: "Asha", Pdf: "https://shop.example/i/1.pdf" }, { Mobile: "9123456789", Name: "Ravi", Pdf: "http://insecure/x.pdf" }],
    "Mobile", { "header:link": "Pdf", "body:1": "Name" });
  const plan = planSend(inv, rows);
  assert.equal(plan.ready.length, 1);
  assert.match(plan.problems[0].error, /https/);
  const r = await sendPlan(client(), inv, plan, { batchId: "b3", sleep: noSleep });
  assert.ok(r[0].ok);
  const last = (await ctl("/__mock/stats")).last;
  assert.equal(last.template.components[0].parameters[0].document.link, "https://shop.example/i/1.pdf");
  const named = tpls.find((t) => t.name === "appointment_reminder");
  assert.deepEqual(toTemplateValues(named, { "body:first_name": "Asha", "body:date": "1 Jan" }), { body: { first_name: "Asha", date: "1 Jan" } });
});

test("stop button stops between messages", async () => {
  const [t] = await client().listTemplates({ name: "order_update" });
  const plan = planSend(t, [1, 2, 3].map((i) => ({ phone: `987654322${i}`, values: { "body:1": "A", "body:2": "B" } })));
  let n = 0;
  const r = await sendPlan(client(), t, plan, { batchId: "b4", sleep: noSleep, shouldStop: () => n >= 1, onResult: () => n++ });
  assert.equal(r.length, 1);
});

test("explanations", () => {
  assert.match(explain(131047), /24-hour/);
  assert.equal(explain(999, "x"), "x");
});
