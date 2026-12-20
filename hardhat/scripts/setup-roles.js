// =====================================================================================
//  Team BlockBites - register the four stakeholder wallets (run by the Admin/deployer)
//
//  Sepolia :  fill roles.config.json with the team's MetaMask addresses, then
//             npx hardhat run scripts/setup-roles.js --network sepolia
//  Local   :  npx hardhat run scripts/setup-roles.js --network localhost
//             (uses Hardhat test accounts #1-#4 automatically)
//
//  Safe to run more than once: wallets that already hold the right role are skipped.
// =====================================================================================
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const Role = { None: 0, Producer: 1, HalalAuthority: 2, Distributor: 3, Retailer: 4 };
const ROLE_LABEL = ["None", "Producer", "Halal Authority", "Distributor", "Retailer"];

async function loadAddresses() {
  if (network.name === "hardhat" || network.name === "localhost") {
    const [, p, h, d, r] = await ethers.getSigners();
    return { producer: p.address, halalAuthority: h.address, distributor: d.address, retailer: r.address };
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "roles.config.json"), "utf8"));
  return cfg;
}

async function main() {
  const recordPath = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  if (!fs.existsSync(recordPath)) {
    throw new Error(`No deployment found for "${network.name}". Run scripts/deploy.js first.`);
  }
  const { address } = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  const [admin] = await ethers.getSigners();
  const sc = await ethers.getContractAt("HalalSnackSupplyChain", address, admin);

  console.log(`Contract ${address} on ${network.name}, admin ${admin.address}\n`);

  const a = await loadAddresses();
  const plan = [
    [a.producer, Role.Producer],
    [a.halalAuthority, Role.HalalAuthority],
    [a.distributor, Role.Distributor],
    [a.retailer, Role.Retailer],
  ];

  // Basic sanity checks before spending gas.
  const seen = new Set();
  for (const [addr, role] of plan) {
    if (!ethers.isAddress(addr) || addr === ethers.ZeroAddress) {
      throw new Error(`roles.config.json: invalid address for ${ROLE_LABEL[role]}: ${addr}`);
    }
    if (addr.toLowerCase() === admin.address.toLowerCase()) {
      throw new Error(`${ROLE_LABEL[role]} must not be the Admin wallet (separation of duties).`);
    }
    if (seen.has(addr.toLowerCase())) throw new Error(`Address ${addr} is listed for two roles.`);
    seen.add(addr.toLowerCase());
  }

  for (const [addr, role] of plan) {
    const current = Number(await sc.roles(addr));
    if (current === role) {
      console.log(`• ${ROLE_LABEL[role].padEnd(16)} ${addr}  already registered - skipped`);
      continue;
    }
    if (current !== Role.None) {
      console.log(`! ${addr} already holds "${ROLE_LABEL[current]}". Revoke it first if this is intended.`);
      continue;
    }
    const tx = await sc.assignRole(addr, role);
    const rc = await tx.wait();
    console.log(`✔ ${ROLE_LABEL[role].padEnd(16)} ${addr}  tx ${tx.hash} (block ${rc.blockNumber})`);
  }
  console.log("\nDone. Roles are now visible with getRoleName(address).");
}

main().catch((err) => {
  console.error("\n✖ Role setup failed:", err.shortMessage || err.message);
  process.exitCode = 1;
});
