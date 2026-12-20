// =====================================================================================
//  Team BlockBites - LOCAL rehearsal of the full batch journey (not for Sepolia)
//  npx hardhat node  +  deploy.js + setup-roles.js on localhost, then:
//  npx hardhat run scripts/demo-flow.js --network localhost
// =====================================================================================
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

async function main() {
  if (network.name === "sepolia") throw new Error("demo-flow.js only runs on local networks.");
  const { address } = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", `${network.name}.json`), "utf8")
  );
  const [, producer, jakim, distributor, retailer] = await ethers.getSigners();
  const sc = await ethers.getContractAt("HalalSnackSupplyChain", address);
  const id = process.env.BATCH_ID || "BB-2026-001";

  const step = async (label, txPromise) => {
    const rc = await (await txPromise).wait();
    console.log(`✔ ${label.padEnd(34)} block ${rc.blockNumber}`);
  };

  await step("Producer creates batch", sc.connect(producer).createBatch(id, "Halal Spiced Potato Chips 150g", "Production line 2, Bangi factory", 5000));
  await step("JAKIM certifies batch", sc.connect(jakim).certifyBatch(id, "JAKIM-HALAL-2026-SNK-001"));
  await step("Producer -> Distributor", sc.connect(producer).transferToDistributor(id, distributor.address));
  await step("Distributor marks In Transit", sc.connect(distributor).updateStatusToInTransit(id));
  await step("Distributor -> Retailer", sc.connect(distributor).transferToRetailer(id, retailer.address));
  await step("Retailer confirms At Retailer", sc.connect(retailer).updateStatusToAtRetailer(id));

  const [halal, cert, status, owner] = await sc.verifyHalalStatus(id);
  console.log(`\nConsumer view: halal=${halal}, cert=${cert}, status=${status}, owner=${owner}`);
  console.log(`History entries: ${(await sc.getBatchHistory(id)).length}`);
}

main().catch((e) => { console.error(e.shortMessage || e.message); process.exitCode = 1; });
