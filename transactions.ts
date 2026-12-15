export class TransactionIssue extends Error {
  constructor(
    message: string,
    readonly hash: string,
    readonly uncertain: boolean,
  ) {
    super(message);
  }
}

export async function trackTransaction(
  hash: string,
  submit: () => Promise<{ status: string }>,
  poll: () => Promise<{ status: string }>,
  progress: (phase: string, hash: string) => void,
) {
  progress("Submitting to Stellar…", hash);
  let sent;
  try {
    sent = await submit();
  } catch {
    throw new TransactionIssue(
      "Submission unconfirmed. Check the transaction before trying again.",
      hash,
      true,
    );
  }
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE")
    throw new TransactionIssue(
      "Stellar did not accept this transaction. Refresh your balance and quote.",
      hash,
      false,
    );
  progress("Waiting for confirmation…", hash);
  const result = await poll().catch(() => null);
  if (result?.status === "FAILED")
    throw new TransactionIssue(
      "Transaction failed. Check the details before retrying. Network fees may apply.",
      hash,
      false,
    );
  if (result?.status !== "SUCCESS")
    throw new TransactionIssue(
      "Confirmation delayed. Check the transaction before trying again.",
      hash,
      true,
    );
  return hash;
}

export function explorer(hash?: string | null) {
  return hash && /^[a-f0-9]{64}$/i.test(hash)
    ? "https://stellar.expert/explorer/testnet/tx/" + hash
    : undefined;
}
