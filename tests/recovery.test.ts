import { test } from "node:test";
import assert from "node:assert/strict";
import { scan, recover, type Journal } from "../recovery";
import { scValToNative } from "@stellar/stellar-sdk";
const ticket = {
  asset: "BTC",
  expiry: 900,
  user: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  id: 0,
};
test("rebuild from contract tickets and resume at failed read without skipping", async () => {
  const journal: Journal = { nextTicket: 0, pending: {} };
  let fail = true;
  const query = async (method: string, index?: any) => {
    if (method === "ticket_count") return 2n;
    const id = Number(scValToNative(index));
    if (fail && id === 1) throw Error("offline");
    return { ...ticket, id, expiry: 900n };
  };
  await assert.rejects(scan(journal, query));
  assert.equal(journal.nextTicket, 1);
  fail = false;
  await scan(journal, query);
  assert.deepEqual(journal.pending, { 0: ticket, 1: { ...ticket, id: 1 } });
});
test("release once at deadline, retry failed transfer and skip paid refunds", async () => {
  let voided = false,
    paid = false;
  const calls: string[] = [];
  const query = async (method: string) =>
    method === "price" ? 0n : method === "voided" ? voided : { paid };
  const invoke = async (method: string) => {
    calls.push(method);
    if (method === "void_market") voided = true;
    else if (!paid && calls.length === 2) throw Error("transfer failed");
    else paid = true;
  };
  await assert.rejects(recover(ticket, 87300, query, invoke));
  await recover(ticket, 87301, query, invoke);
  await recover(ticket, 87302, query, invoke);
  assert.deepEqual(calls, ["void_market", "refund", "refund"]);
});
test("settle through last second and resolve already settled positions even after a long outage", async () => {
  let price = 0n;
  const query = async (method: string) =>
    method === "price" ? price : { resolved: false };
  const calls: string[] = [];
  const invoke = async (method: string) => {
    calls.push(method);
  };
  assert.equal(await recover(ticket, 899, query, invoke), false);
  await recover(ticket, 87299, query, invoke);
  price = 100n;
  await recover(ticket, 999999, query, invoke);
  assert.deepEqual(calls, ["settle", "resolve", "resolve"]);
});
