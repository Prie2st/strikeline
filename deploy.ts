// Invoked explicitly after the reset with an existing testnet CLI identity.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import "./verify";
const [identity, recipient] = process.argv.slice(2);
if (
  !identity ||
  !/^[-a-zA-Z0-9_]{1,40}$/.test(identity) ||
  !/^G[A-Z2-7]{55}$/.test(recipient || "")
)
  throw Error("Expected CLI alias and public recipient G address");
if (process.env.MARKET_ID)
  throw Error("MARKET_ID already set. Refusing a duplicate deployment.");
function cli(...args: string[]) {
  return execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}
function save(name: string, id: string) {
  if (!/^C[A-Z2-7]{55}$/.test(id)) throw Error("Unexpected deployment result");
  const env = readFileSync(".env", "utf8");
  const entry = new RegExp("^" + name + "=.*$", "m");
  if (!entry.test(env)) throw Error("Missing .env field " + name);
  writeFileSync(".env", env.replace(entry, name + "=" + id));
  console.log(name, id);
}
const admin = cli("keys", "public-key", identity);
const common = ["--source-account", identity, "--network", "testnet"];
const wasm = "target/wasm32v1-none/release/";
cli("contract", "build");
let token = process.env.TOKEN_ID;
if (!token) {
  token = cli(
    "contract",
    "deploy",
    "--wasm",
    wasm + "demo_usdc.wasm",
    ...common,
    "--",
    "--admin",
    admin,
  );
  save("TOKEN_ID", token);
  cli(
    "contract",
    "invoke",
    "--id",
    token,
    ...common,
    "--",
    "mint",
    "--to",
    recipient,
    "--amount",
    "100000000000",
  );
}
const cfg = JSON.stringify({
  admin,
  backup: null,
  redstone: process.env.REDSTONE_ID,
  feed: process.env.REFLECTOR_ID,
  token,
});
save(
  "MARKET_ID",
  cli(
    "contract",
    "deploy",
    "--wasm",
    wasm + "strikeline.wasm",
    ...common,
    "--",
    "--cfg",
    cfg,
  ),
);
