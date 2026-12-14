import { StellarWalletsKit as kit } from "@stellar-wallets-kit/kit";
import { VarialModule } from "@stellar-wallets-kit/kit/modules/varial";
import { networkPassphrase } from "./chain";
kit.init({ modules: [new VarialModule()] });
export const connect = async () => (await kit.authModal()).address;
export const sign = async (s: string) =>
  (await kit.signTransaction(s, { networkPassphrase })).signedTxXdr;
export const disconnect = () => kit.disconnect();
