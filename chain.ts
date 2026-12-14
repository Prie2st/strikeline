import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal as sc,
  scValToNative,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
export const server = new rpc.Server("https://soroban-testnet.stellar.org");
export const networkPassphrase = Networks.TESTNET;
export const sym = (s: string) => sc(s, { type: "symbol" }),
  time = (n: number) => sc(BigInt(n), { type: "u64" }),
  usd = (v: number) => sc(BigInt(Math.round(v * 1e7)), { type: "i128" }),
  addr = (s: string) => Address.fromString(s).toScVal(),
  uint = (n: number) => sc(n, { type: "u32" });
export type Arg = xdr.ScVal;
function tx(source: Account, id: string, method: string, args: Arg[]) {
  return new TransactionBuilder(source, { fee: "10000", networkPassphrase })
    .addOperation(new Contract(id).call(method, ...args))
    .setTimeout(120)
    .build();
}
export async function read(id: string, method: string, ...args: Arg[]) {
  const source = new Account(
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    "0",
  );
  const result = await server.simulateTransaction(tx(source, id, method, args));
  if (!rpc.Api.isSimulationSuccess(result) || !result.result)
    throw Error("Simulation failed for " + method);
  return scValToNative(result.result.retval);
}
export async function send(
  id: string,
  user: string,
  sign: (s: string) => Promise<string>,
  method: string,
  ...args: Arg[]
) {
  const prepared = await server.prepareTransaction(
    tx(await server.getAccount(user), id, method, args),
  );
  const signed = TransactionBuilder.fromXDR(
    await sign(prepared.toXDR()),
    networkPassphrase,
  );
  const sent = await server.sendTransaction(signed);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE")
    throw Error("Submission " + sent.status);
  const result = await server.pollTransaction(sent.hash, { attempts: 20 });
  if (result.status !== "SUCCESS") throw Error(result.status + " " + sent.hash);
  return sent.hash;
}
export const assets = ["BTC", "ETH", "XLM"];
export const periods = [900, 3600, 14400, 86400];
export function expiry(now: number, p: number) {
  return Math.floor(now / p) * p + p;
}
