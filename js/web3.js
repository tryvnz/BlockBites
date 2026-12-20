// =====================================================================================
//  Team BlockBites - js/web3.js: Web3 bridge between the web front-end and HalalSnackSupplyChain
//  Library : ethers.js v6 (loaded as an ES module from jsDelivr, no build step needed)
//  Wallet  : MetaMask (EIP-1193 provider at window.ethereum)
//
//  Usage in any page:
//    <script type="module">
//      import * as BB from "./web3.js";
//      const me = await BB.connectWallet();            // { address, role, roleName, chainId }
//      await BB.createBatch("BB-2026-001", "Halal Spiced Potato Chips 150g", "Line 2", 5000,
//                           { onStatus: (stage, info) => console.log(stage, info) });
//      const v = await BB.verifyHalalStatus("BB-2026-001");   // works WITHOUT a wallet
//    </script>
//
//  Design rules
//    * READS always go through a public read-only RPC, so the Consumer page needs no wallet
//      and every dashboard still loads if MetaMask is missing, locked or on the wrong network.
//    * WRITES go through MetaMask. Before the MetaMask popup appears, each write is simulated
//      (staticCall) so a contract revert is shown as a plain message and no gas is wasted.
//    * Every error is turned into one short human-readable sentence by friendlyError().
// =====================================================================================

import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.min.js";
import { CONTRACT_ADDRESS, CHAIN_ID, ABI } from "./config.js";

// -------------------------------------------------------------------------------------
// 1. CONSTANTS
// -------------------------------------------------------------------------------------

export const Role = Object.freeze({ None: 0, Producer: 1, HalalAuthority: 2, Distributor: 3, Retailer: 4 });
export const Status = Object.freeze({ Created: 0, Certified: 1, InTransit: 2, AtRetailer: 3 });
export const ROLE_NAMES = ["None", "Producer", "Halal Authority", "Distributor", "Retailer"];
export const STATUS_NAMES = ["Created", "Certified", "In Transit", "At Retailer"];

/** Networks the front-end understands. CHAIN_ID (from config.js) selects one. */
export const NETWORKS = {
  11155111: {
    name: "Sepolia",
    chainIdHex: "0xaa36a7",
    readRpcUrls: [
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://sepolia.drpc.org",
      "https://rpc.sepolia.org",
    ],
    explorer: "https://sepolia.etherscan.io",
    nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  },
  31337: {
    name: "Hardhat Local",
    chainIdHex: "0x7a69",
    readRpcUrls: ["http://127.0.0.1:8545"],
    explorer: null,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  },
};

export const TARGET = NETWORKS[CHAIN_ID];
if (!TARGET) throw new Error(`blockbites-web3: unsupported CHAIN_ID ${CHAIN_ID} in config.js`);

export { CONTRACT_ADDRESS, CHAIN_ID };

// -------------------------------------------------------------------------------------
// 2. INTERNAL STATE
// -------------------------------------------------------------------------------------

let readProvider = null;   // ethers.JsonRpcProvider (public RPC, no wallet)
let readContract = null;   // contract bound to readProvider
let browserProvider = null; // ethers.BrowserProvider around MetaMask (recreated after chain changes)
let currentAccount = null;

const eth = () => (typeof window !== "undefined" ? window.ethereum : undefined);

// -------------------------------------------------------------------------------------
// 3. READ-ONLY CONNECTION (Consumer page, dashboards) - no wallet required
// -------------------------------------------------------------------------------------

/** Returns a contract instance for reading, trying each public RPC until one answers. */
export async function getReadContract() {
  if (readContract) return readContract;
  const network = ethers.Network.from(CHAIN_ID);
  let lastError;
  for (const url of TARGET.readRpcUrls) {
    try {
      const p = new ethers.JsonRpcProvider(url, network, { staticNetwork: network });
      const code = await withTimeout(p.getCode(CONTRACT_ADDRESS), 8000);
      if (code === "0x") {
        throw new Error(`No contract found at ${CONTRACT_ADDRESS} on ${TARGET.name}.`);
      }
      readProvider = p;
      readContract = new ethers.Contract(CONTRACT_ADDRESS, ABI, p);
      return readContract;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Cannot reach the ${TARGET.name} network right now. Check your internet connection and try again.` +
      (lastError ? ` (${lastError.shortMessage || lastError.message})` : "")
  );
}

// -------------------------------------------------------------------------------------
// 4. WALLET CONNECTION (MetaMask)
// -------------------------------------------------------------------------------------

export function hasWallet() {
  return Boolean(eth());
}

/** Address of the connected MetaMask account, or null. */
export function getConnectedAccount() {
  return currentAccount;
}

/**
 * Asks MetaMask for an account, makes sure it is on the right network and
 * returns { address, role, roleName, chainId }.
 */
export async function connectWallet() {
  if (!hasWallet()) {
    throw new Error("MetaMask was not found. Install the MetaMask browser extension, then reload this page.");
  }
  try {
    const accounts = await eth().request({ method: "eth_requestAccounts" });
    if (!accounts || accounts.length === 0) throw new Error("No MetaMask account is unlocked.");
    currentAccount = ethers.getAddress(accounts[0]);
    await ensureCorrectNetwork();
    const role = await getRole(currentAccount);
    return { address: currentAccount, role, roleName: ROLE_NAMES[role], chainId: CHAIN_ID };
  } catch (err) {
    throw new Error(friendlyError(err));
  }
}

/** Returns the already-authorised account without opening a popup (for page reloads). */
export async function getExistingConnection() {
  if (!hasWallet()) return null;
  const accounts = await eth().request({ method: "eth_accounts" });
  if (!accounts || accounts.length === 0) return null;
  currentAccount = ethers.getAddress(accounts[0]);
  const role = await getRole(currentAccount);
  return { address: currentAccount, role, roleName: ROLE_NAMES[role], chainId: await getWalletChainId() };
}

export async function getWalletChainId() {
  if (!hasWallet()) return null;
  return Number(await eth().request({ method: "eth_chainId" }));
}

export async function isOnCorrectNetwork() {
  return (await getWalletChainId()) === CHAIN_ID;
}

/** Switches MetaMask to the target network, adding it first if MetaMask does not know it. */
export async function ensureCorrectNetwork() {
  if (await isOnCorrectNetwork()) return;
  try {
    await eth().request({ method: "wallet_switchEthereumChain", params: [{ chainId: TARGET.chainIdHex }] });
  } catch (err) {
    const code = err?.code ?? err?.data?.originalError?.code;
    if (code === 4902) {
      await eth().request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: TARGET.chainIdHex,
          chainName: TARGET.name,
          nativeCurrency: TARGET.nativeCurrency,
          rpcUrls: TARGET.readRpcUrls,
          blockExplorerUrls: TARGET.explorer ? [TARGET.explorer] : [],
        }],
      });
    } else {
      throw err;
    }
  }
  browserProvider = null; // force a fresh provider for the new chain
  if (!(await isOnCorrectNetwork())) {
    throw new Error(`Please switch MetaMask to the ${TARGET.name} network.`);
  }
}

/**
 * Calls handler({ type, address, chainId }) when the user switches account or network
 * in MetaMask. type is "accountsChanged" | "chainChanged" | "disconnected".
 * Returns a function that removes the listeners.
 */
export function onWalletChange(handler) {
  if (!hasWallet()) return () => {};
  const onAccounts = async (accounts) => {
    browserProvider = null;
    if (!accounts || accounts.length === 0) {
      currentAccount = null;
      handler({ type: "disconnected", address: null, chainId: await getWalletChainId() });
      return;
    }
    currentAccount = ethers.getAddress(accounts[0]);
    handler({ type: "accountsChanged", address: currentAccount, chainId: await getWalletChainId() });
  };
  const onChain = (hexId) => {
    browserProvider = null;
    handler({ type: "chainChanged", address: currentAccount, chainId: Number(hexId) });
  };
  eth().on("accountsChanged", onAccounts);
  eth().on("chainChanged", onChain);
  return () => {
    eth().removeListener("accountsChanged", onAccounts);
    eth().removeListener("chainChanged", onChain);
  };
}

async function getWriteContract() {
  if (!hasWallet()) throw new Error("MetaMask is required to submit transactions.");
  if (!currentAccount) await connectWallet();
  await ensureCorrectNetwork();
  if (!browserProvider) browserProvider = new ethers.BrowserProvider(eth(), "any");
  const signer = await browserProvider.getSigner(currentAccount);
  return new ethers.Contract(CONTRACT_ADDRESS, ABI, signer);
}

// -------------------------------------------------------------------------------------
// 5. READ FUNCTIONS (all return plain JavaScript objects)
// -------------------------------------------------------------------------------------

export async function getRole(address) {
  const c = await getReadContract();
  return Number(await c.roles(address));
}

export async function getRoleName(address) {
  return ROLE_NAMES[await getRole(address)];
}

export async function getAdmin() {
  return (await getReadContract()).admin();
}

export async function isBatchRegistered(batchId) {
  return (await getReadContract()).isBatchRegistered(clean(batchId));
}

export async function getTotalBatches() {
  return Number(await (await getReadContract()).getTotalBatches());
}

export async function getAllBatchIds() {
  return [...(await (await getReadContract()).getAllBatchIds())];
}

/** Full batch record, or null if the batch ID is not registered. */
export async function getBatch(batchId) {
  const id = clean(batchId);
  const c = await getReadContract();
  if (!(await c.isBatchRegistered(id))) return null;
  const b = await c.getBatch(id);
  return {
    batchId: b.batchId,
    productName: b.productName,
    batchDetails: b.batchDetails,
    quantity: Number(b.quantity),
    producer: b.producer,
    currentOwner: b.currentOwner,
    status: Number(b.status),
    statusName: STATUS_NAMES[Number(b.status)],
    isHalalCertified: b.isHalalCertified,
    halalCertRef: b.halalCertRef,
    certifiedBy: b.certifiedBy === ethers.ZeroAddress ? null : b.certifiedBy,
    createdAt: toDate(b.createdAt),
    certifiedAt: b.certifiedAt === 0n ? null : toDate(b.certifiedAt),
    lastUpdated: toDate(b.lastUpdated),
  };
}

/** Consumer quick check, or null if the batch ID is not registered. */
export async function verifyHalalStatus(batchId) {
  const id = clean(batchId);
  const c = await getReadContract();
  if (!(await c.isBatchRegistered(id))) return null;
  const [isHalalCertified, halalCertRef, currentStatus, currentOwner] = await c.verifyHalalStatus(id);
  return { batchId: id, isHalalCertified, halalCertRef, currentStatus, currentOwner };
}

/** Every recorded step of the journey, oldest first (empty array if not registered). */
export async function getBatchHistory(batchId) {
  const id = clean(batchId);
  const c = await getReadContract();
  if (!(await c.isBatchRegistered(id))) return [];
  const rows = await c.getBatchHistory(id);
  return rows.map((h) => ({
    action: h.action,
    actor: h.actor,
    owner: h.owner,
    status: Number(h.status),
    statusName: STATUS_NAMES[Number(h.status)],
    timestamp: toDate(h.timestamp),
  }));
}

/** Everything the Consumer Verification page needs in one call. */
export async function getConsumerView(batchId) {
  const batch = await getBatch(batchId);
  if (!batch) return null;
  const history = await getBatchHistory(batchId);
  // Attach role names to every wallet in the journey so the page can show "Distributor" etc.
  const wallets = [...new Set([batch.producer, batch.currentOwner, batch.certifiedBy, ...history.flatMap((h) => [h.actor, h.owner])].filter(Boolean))];
  const roleOf = {};
  await Promise.all(wallets.map(async (w) => { roleOf[w] = await getRoleName(w); }));
  return {
    batch,
    history: history.map((h) => ({ ...h, actorRole: roleOf[h.actor], ownerRole: roleOf[h.owner] })),
    roleOf,
  };
}

// -------------------------------------------------------------------------------------
// 6. WRITE FUNCTIONS (MetaMask)
//    options.onStatus(stage, info) is called with:
//      "checking"            - simulating the call before asking MetaMask
//      "awaiting-signature"  - MetaMask popup is open
//      "pending"             - { hash, explorerUrl } transaction sent, waiting to be mined
//      "confirmed"           - { hash, blockNumber, explorerUrl }
//    Resolves to { hash, blockNumber, explorerUrl }. Rejects with a friendly Error.
// -------------------------------------------------------------------------------------

export const assignRole = async (account, role, o) => send("assignRole", [addr(account, "Wallet"), Number(role)], o);
export const revokeRole = async (account, o) => send("revokeRole", [addr(account, "Wallet")], o);

export const createBatch = async (batchId, productName, batchDetails, quantity, o) =>
  send("createBatch", [clean(batchId), String(productName ?? "").trim(), String(batchDetails ?? "").trim(), qty(quantity)], o);

export const certifyBatch = async (batchId, halalCertRef, o) =>
  send("certifyBatch", [clean(batchId), String(halalCertRef ?? "").trim()], o);

export const transferToDistributor = async (batchId, distributor, o) =>
  send("transferToDistributor", [clean(batchId), addr(distributor, "Distributor")], o);

export const updateStatusToInTransit = async (batchId, o) => send("updateStatusToInTransit", [clean(batchId)], o);

export const transferToRetailer = async (batchId, retailer, o) =>
  send("transferToRetailer", [clean(batchId), addr(retailer, "Retailer")], o);

export const updateStatusToAtRetailer = async (batchId, o) => send("updateStatusToAtRetailer", [clean(batchId)], o);

async function send(method, args, { onStatus = () => {} } = {}) {
  try {
    const c = await getWriteContract();

    onStatus("checking");
    await c[method].staticCall(...args); // surfaces the contract's revert message, costs no gas

    onStatus("awaiting-signature");
    const tx = await c[method](...args);
    const explorerUrl = txUrl(tx.hash);
    onStatus("pending", { hash: tx.hash, explorerUrl });

    const receipt = await tx.wait(1);
    if (!receipt || receipt.status !== 1) throw new Error("The transaction was mined but failed.");
    const result = { hash: tx.hash, blockNumber: receipt.blockNumber, explorerUrl };
    onStatus("confirmed", result);
    return result;
  } catch (err) {
    throw new Error(friendlyError(err));
  }
}

// -------------------------------------------------------------------------------------
// 7. LIVE EVENTS (optional - refresh dashboards when anything changes on-chain)
// -------------------------------------------------------------------------------------

/**
 * Calls handler({ name, batchId, args, txHash }) for every contract event.
 * Returns an async function that stops listening.
 */
export async function subscribeToEvents(handler) {
  const c = await getReadContract();
  const names = ["RoleAssigned", "RoleRevoked", "BatchCreated", "BatchCertified", "BatchTransferred", "StatusUpdated"];
  const listeners = names.map((name) => {
    const fn = (...params) => {
      const ev = params[params.length - 1];
      const args = ev?.args ? ev.args.toObject() : {};
      handler({ name, batchId: args.batchId ?? null, args, txHash: ev?.log?.transactionHash ?? null });
    };
    c.on(name, fn);
    return [name, fn];
  });
  return async () => { for (const [n, fn] of listeners) await c.off(n, fn); };
}

// -------------------------------------------------------------------------------------
// 8. ERROR HANDLING
// -------------------------------------------------------------------------------------

/** Turns any wallet / RPC / contract error into one short sentence for the UI. */
export function friendlyError(err) {
  if (!err) return "Unknown error.";
  const codes = [err.code, err.info?.error?.code, err.error?.code, err.data?.originalError?.code];
  const has = (c) => codes.includes(c);

  if (has("ACTION_REJECTED") || has(4001)) return "You rejected the request in MetaMask.";
  if (has(-32002)) return "MetaMask already has a request open. Click the MetaMask icon to finish it.";
  if (has(4100)) return "MetaMask has not authorised this site. Click Connect Wallet first.";
  if (has(4902)) return `The ${TARGET.name} network is not in MetaMask. Add it, then try again.`;
  if (has("INSUFFICIENT_FUNDS")) return `Not enough ${TARGET.name} ETH to pay the gas fee. Get test ETH from a Sepolia faucet.`;
  if (has("NETWORK_ERROR") || has("TIMEOUT") || has("SERVER_ERROR"))
    return `Cannot reach the ${TARGET.name} network. Check your internet connection and try again.`;

  // Contract revert: ethers v6 puts the require() message in err.reason
  if (has("CALL_EXCEPTION")) {
    if (err.reason) return err.reason;
    return "The contract rejected this action (it is not allowed in the current state or for this account).";
  }
  if (has("INVALID_ARGUMENT")) return "One of the values entered is not valid.";
  if (err.reason) return err.reason;

  const msg = err.shortMessage || err.message || String(err);
  if (/network changed/i.test(msg)) return "The network changed in MetaMask. Please try again.";
  return msg.replace(/^Error:\s*/, "").slice(0, 200);
}

// -------------------------------------------------------------------------------------
// 9. SMALL HELPERS
// -------------------------------------------------------------------------------------

export function txUrl(hash) {
  return TARGET.explorer ? `${TARGET.explorer}/tx/${hash}` : null;
}

export function addressUrl(address) {
  return TARGET.explorer ? `${TARGET.explorer}/address/${address}` : null;
}

export function shortAddress(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

/** Reads ?batch=BB-2026-001 from the page URL (used by QR-code links). */
export function getBatchIdFromUrl() {
  if (typeof window === "undefined") return null;
  const v = new URLSearchParams(window.location.search).get("batch");
  return v ? v.trim() : null;
}

function clean(batchId) {
  const id = String(batchId ?? "").trim();
  if (!id) throw new Error("Please enter a Batch ID.");
  return id;
}

function addr(value, label) {
  const v = String(value ?? "").trim();
  if (!ethers.isAddress(v)) throw new Error(`${label} address is not a valid Ethereum address.`);
  return ethers.getAddress(v);
}

function qty(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error("Quantity must be a whole number greater than zero.");
  return BigInt(n);
}

function toDate(seconds) {
  return new Date(Number(seconds) * 1000);
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}
