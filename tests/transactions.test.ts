import { test } from "node:test";
import assert from "node:assert/strict";
import { trackTransaction, TransactionIssue, explorer } from "../transactions";
const hash = "af".repeat(32);
const returns = (status: string) => async () => ({ status });
const offline = async () => {
  throw new Error("RPC connection interrupted");
};
test("pending and duplicate submissions retain a testnet receipt through confirmation", async () => {
  for (const status of ["PENDING", "DUPLICATE"]) {
    const phases: string[] = [];
    const confirmed = await trackTransaction(
      hash,
      returns(status),
      returns("SUCCESS"),
      (phase, id) => {
        assert.equal(id, hash);
        phases.push(phase);
      },
    );
    assert.equal(confirmed, hash);
    assert.deepEqual(phases, [
      "Submitting to Stellar…",
      "Waiting for confirmation…",
    ]);
  }
  assert.equal(
    explorer(hash),
    "https://stellar.expert/explorer/testnet/tx/" + hash,
  );
  assert.equal(explorer("bad hash"), undefined);
});
test("uncertain outcomes preserve the hash and warn against resubmission", async () => {
  for (const [submit, poll] of [
    [offline, returns("SUCCESS")],
    [returns("PENDING"), offline],
    [returns("PENDING"), returns("NOT_FOUND")],
  ]) {
    await assert.rejects(
      trackTransaction(hash, submit, poll, () => {}),
      (e) =>
        e instanceof TransactionIssue &&
        e.hash === hash &&
        e.uncertain &&
        e.message.includes("before trying again"),
    );
  }
});
test("rejected submissions skip polling and confirmed failures are explicit", async () => {
  let polls = 0;
  for (const status of ["ERROR", "PENDING"]) {
    await assert.rejects(
      trackTransaction(
        hash,
        returns(status),
        async () => {
          polls++;
          return { status: "FAILED" };
        },
        () => {},
      ),
      (e) => e instanceof TransactionIssue && !e.uncertain && e.hash === hash,
    );
  }
  assert.equal(polls, 1);
});
