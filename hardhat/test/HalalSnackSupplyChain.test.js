// =====================================================================================
//  Team BlockBites - automated tests for HalalSnackSupplyChain.sol
//  Run with:  npx hardhat test
// =====================================================================================
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const Role = { None: 0, Producer: 1, HalalAuthority: 2, Distributor: 3, Retailer: 4 };
const Status = { Created: 0, Certified: 1, InTransit: 2, AtRetailer: 3 };

const BATCH = "BB-2026-001";
const PRODUCT = "Halal Spiced Potato Chips 150g";
const DETAILS = "Production line 2, Bangi factory";
const CERT = "JAKIM-HALAL-2026-SNK-001";

describe("HalalSnackSupplyChain", function () {
  // Fresh contract + all five stakeholder wallets registered (same setup as the Sepolia demo).
  async function deployWithRolesFixture() {
    const [admin, producer, jakim, distributor, retailer, outsider] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("HalalSnackSupplyChain");
    const sc = await Factory.deploy();
    await sc.waitForDeployment();

    await sc.assignRole(producer.address, Role.Producer);
    await sc.assignRole(jakim.address, Role.HalalAuthority);
    await sc.assignRole(distributor.address, Role.Distributor);
    await sc.assignRole(retailer.address, Role.Retailer);

    return { sc, admin, producer, jakim, distributor, retailer, outsider };
  }

  async function createdBatchFixture() {
    const f = await deployWithRolesFixture();
    await f.sc.connect(f.producer).createBatch(BATCH, PRODUCT, DETAILS, 5000);
    return f;
  }

  // -------------------------------------------------------------------------------
  describe("Deployment & role management", function () {
    it("makes the deployer the admin", async function () {
      const { sc, admin } = await loadFixture(deployWithRolesFixture);
      expect(await sc.admin()).to.equal(admin.address);
    });

    it("registers each stakeholder with its role and readable name", async function () {
      const { sc, producer, jakim, distributor, retailer, outsider } = await loadFixture(deployWithRolesFixture);
      expect(await sc.roles(producer.address)).to.equal(Role.Producer);
      expect(await sc.getRoleName(jakim.address)).to.equal("Halal Authority");
      expect(await sc.getRoleName(distributor.address)).to.equal("Distributor");
      expect(await sc.getRoleName(retailer.address)).to.equal("Retailer");
      expect(await sc.getRoleName(outsider.address)).to.equal("None");
    });

    it("emits RoleAssigned", async function () {
      const { sc, admin, outsider } = await loadFixture(deployWithRolesFixture);
      await expect(sc.assignRole(outsider.address, Role.Retailer))
        .to.emit(sc, "RoleAssigned")
        .withArgs(outsider.address, Role.Retailer, admin.address);
    });

    it("rejects role assignment by a non-admin", async function () {
      const { sc, producer, outsider } = await loadFixture(deployWithRolesFixture);
      await expect(sc.connect(producer).assignRole(outsider.address, Role.Producer))
        .to.be.revertedWith("Access denied: caller is not the admin");
    });

    it("enforces one role per wallet, no zero address, no Role.None", async function () {
      const { sc, producer, outsider } = await loadFixture(deployWithRolesFixture);
      await expect(sc.assignRole(producer.address, Role.HalalAuthority)).to.be.revertedWith("Account already has a role");
      await expect(sc.assignRole(ethers.ZeroAddress, Role.Producer)).to.be.revertedWith("Invalid address: zero address");
      await expect(sc.assignRole(outsider.address, Role.None)).to.be.revertedWith("Invalid role: use revokeRole to remove a role");
    });

    it("revokes a role and emits RoleRevoked", async function () {
      const { sc, admin, distributor, outsider } = await loadFixture(deployWithRolesFixture);
      await expect(sc.revokeRole(distributor.address))
        .to.emit(sc, "RoleRevoked")
        .withArgs(distributor.address, Role.Distributor, admin.address);
      expect(await sc.roles(distributor.address)).to.equal(Role.None);
      await expect(sc.revokeRole(outsider.address)).to.be.revertedWith("Account has no role to revoke");
    });
  });

  // -------------------------------------------------------------------------------
  describe("Full lifecycle (happy path)", function () {
    it("moves one batch Created -> Certified -> In Transit -> At Retailer with full history", async function () {
      const { sc, producer, jakim, distributor, retailer } = await loadFixture(deployWithRolesFixture);

      await expect(sc.connect(producer).createBatch(BATCH, PRODUCT, DETAILS, 5000))
        .to.emit(sc, "BatchCreated");
      await expect(sc.connect(jakim).certifyBatch(BATCH, CERT))
        .to.emit(sc, "BatchCertified");
      await expect(sc.connect(producer).transferToDistributor(BATCH, distributor.address))
        .to.emit(sc, "BatchTransferred")
        .withArgs(BATCH, producer.address, distributor.address, Role.Distributor, (t) => t > 0n);
      await expect(sc.connect(distributor).updateStatusToInTransit(BATCH))
        .to.emit(sc, "StatusUpdated")
        .withArgs(BATCH, Status.Certified, Status.InTransit, distributor.address, (t) => t > 0n);
      await expect(sc.connect(distributor).transferToRetailer(BATCH, retailer.address))
        .to.emit(sc, "BatchTransferred");
      await expect(sc.connect(retailer).updateStatusToAtRetailer(BATCH))
        .to.emit(sc, "StatusUpdated")
        .withArgs(BATCH, Status.InTransit, Status.AtRetailer, retailer.address, (t) => t > 0n);

      const b = await sc.getBatch(BATCH);
      expect(b.status).to.equal(Status.AtRetailer);
      expect(b.currentOwner).to.equal(retailer.address);
      expect(b.producer).to.equal(producer.address);
      expect(b.certifiedBy).to.equal(jakim.address);
      expect(b.isHalalCertified).to.equal(true);
      expect(b.quantity).to.equal(5000n);

      const [halal, certRef, statusText, owner] = await sc.verifyHalalStatus(BATCH);
      expect(halal).to.equal(true);
      expect(certRef).to.equal(CERT);
      expect(statusText).to.equal("At Retailer");
      expect(owner).to.equal(retailer.address);

      const history = await sc.getBatchHistory(BATCH);
      expect(history.length).to.equal(6);
      expect(history.map((h) => h.actor)).to.deep.equal([
        producer.address, jakim.address, producer.address,
        distributor.address, distributor.address, retailer.address,
      ]);
      expect(history.map((h) => Number(h.status))).to.deep.equal([0, 1, 1, 2, 2, 3]);

      expect(await sc.getTotalBatches()).to.equal(1n);
      expect(await sc.getAllBatchIds()).to.deep.equal([BATCH]);
      expect(await sc.isBatchRegistered(BATCH)).to.equal(true);
      expect(await sc.isBatchRegistered("BB-NOPE")).to.equal(false);
    });
  });

  // -------------------------------------------------------------------------------
  describe("Validation & access control", function () {
    it("createBatch: only Producer, no duplicates, no empty fields", async function () {
      const { sc, producer, jakim } = await loadFixture(createdBatchFixture);
      await expect(sc.connect(jakim).createBatch("BB-2", PRODUCT, DETAILS, 1))
        .to.be.revertedWith("Access denied: caller is not a registered Producer");
      await expect(sc.connect(producer).createBatch(BATCH, PRODUCT, DETAILS, 1)).to.be.revertedWith("Batch ID already exists");
      await expect(sc.connect(producer).createBatch("", PRODUCT, DETAILS, 1)).to.be.revertedWith("Batch ID cannot be empty");
      await expect(sc.connect(producer).createBatch("BB-2", "", DETAILS, 1)).to.be.revertedWith("Product name cannot be empty");
      await expect(sc.connect(producer).createBatch("BB-2", PRODUCT, DETAILS, 0)).to.be.revertedWith("Quantity must be greater than zero");
    });

    it("certifyBatch: only Halal Authority, once, non-empty reference, existing batch", async function () {
      const { sc, producer, jakim } = await loadFixture(createdBatchFixture);
      await expect(sc.connect(producer).certifyBatch(BATCH, CERT))
        .to.be.revertedWith("Access denied: caller is not a registered Halal Authority");
      await expect(sc.connect(jakim).certifyBatch(BATCH, "")).to.be.revertedWith("Halal certificate reference cannot be empty");
      await expect(sc.connect(jakim).certifyBatch("BB-NOPE", CERT)).to.be.revertedWith("Batch does not exist");
      await sc.connect(jakim).certifyBatch(BATCH, CERT);
      await expect(sc.connect(jakim).certifyBatch(BATCH, CERT)).to.be.revertedWith("Batch is already halal certified");
    });

    it("transferToDistributor: requires certification and a registered Distributor", async function () {
      const { sc, producer, jakim, distributor, retailer } = await loadFixture(createdBatchFixture);
      await expect(sc.connect(producer).transferToDistributor(BATCH, distributor.address))
        .to.be.revertedWith("Batch must be halal certified before transfer");
      await sc.connect(jakim).certifyBatch(BATCH, CERT);
      await expect(sc.connect(producer).transferToDistributor(BATCH, retailer.address))
        .to.be.revertedWith("Recipient is not a registered Distributor");
    });

    it("blocks a Producer that does not own the batch", async function () {
      const { sc, admin, jakim, distributor, outsider } = await loadFixture(createdBatchFixture);
      await sc.connect(admin).assignRole(outsider.address, Role.Producer);
      await sc.connect(jakim).certifyBatch(BATCH, CERT);
      await expect(sc.connect(outsider).transferToDistributor(BATCH, distributor.address))
        .to.be.revertedWith("Access denied: caller is not the current owner of this batch");
    });

    it("enforces the strict status order (no skipping)", async function () {
      const { sc, producer, jakim, distributor, retailer } = await loadFixture(createdBatchFixture);
      await sc.connect(jakim).certifyBatch(BATCH, CERT);
      await sc.connect(producer).transferToDistributor(BATCH, distributor.address);
      // cannot hand to retailer before In Transit
      await expect(sc.connect(distributor).transferToRetailer(BATCH, retailer.address))
        .to.be.revertedWith("Batch must be In Transit before transfer to Retailer");
      await sc.connect(distributor).updateStatusToInTransit(BATCH);
      // cannot mark In Transit twice
      await expect(sc.connect(distributor).updateStatusToInTransit(BATCH))
        .to.be.revertedWith("Invalid status change: batch must be Certified before In Transit");
      // retailer cannot confirm arrival before owning it
      await expect(sc.connect(retailer).updateStatusToAtRetailer(BATCH))
        .to.be.revertedWith("Access denied: caller is not the current owner of this batch");
      await sc.connect(distributor).transferToRetailer(BATCH, retailer.address);
      await sc.connect(retailer).updateStatusToAtRetailer(BATCH);
      await expect(sc.connect(retailer).updateStatusToAtRetailer(BATCH))
        .to.be.revertedWith("Invalid status change: batch must be In Transit before At Retailer");
    });

    it("read functions revert for unknown batches", async function () {
      const { sc } = await loadFixture(deployWithRolesFixture);
      await expect(sc.getBatch("BB-NOPE")).to.be.revertedWith("Batch does not exist");
      await expect(sc.verifyHalalStatus("BB-NOPE")).to.be.revertedWith("Batch does not exist");
      await expect(sc.getBatchHistory("BB-NOPE")).to.be.revertedWith("Batch does not exist");
    });
  });
});
