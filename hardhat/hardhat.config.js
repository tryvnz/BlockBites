// =====================================================================================
//  Team BlockBites - Halal Supply Chain Tracking dApp
//  Hardhat configuration (Phase 2: migration from Remix to Hardhat + Sepolia deployment)
// =====================================================================================
//
//  Secrets are NOT written in this file. They are stored with Hardhat's built-in
//  configuration-variable store (kept outside the project folder, never committed):
//
//      npx hardhat vars set SEPOLIA_RPC_URL      (e.g. https://eth-sepolia.g.alchemy.com/v2/<key>)
//      npx hardhat vars set SEPOLIA_PRIVATE_KEY  (private key of the DEPLOYER / Admin test wallet)
//      npx hardhat vars set ETHERSCAN_API_KEY    (optional - only for source-code verification)
//
//  Use a MetaMask account that holds ONLY Sepolia test ETH. Never use a wallet with real funds.
// =====================================================================================

require("@nomicfoundation/hardhat-toolbox"); // ethers v6, chai matchers, hardhat-verify, gas reporter
const { vars } = require("hardhat/config");

const SEPOLIA_RPC_URL = vars.get("SEPOLIA_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com");
const SEPOLIA_PRIVATE_KEY = vars.has("SEPOLIA_PRIVATE_KEY") ? vars.get("SEPOLIA_PRIVATE_KEY") : null;
const ETHERSCAN_API_KEY = vars.get("ETHERSCAN_API_KEY", "");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20", // same compiler line as Phase 1 (pragma ^0.8.20)
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris", // safe default for every public testnet and the Remix VM
    },
  },

  defaultNetwork: "hardhat",

  networks: {
    // In-process network used by `npx hardhat test` (20 funded test accounts).
    hardhat: { chainId: 31337 },

    // Local JSON-RPC node started with `npx hardhat node` (for front-end testing).
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },

    // Ethereum Sepolia public testnet (final deployment target).
    sepolia: {
      url: SEPOLIA_RPC_URL,
      chainId: 11155111,
      accounts: SEPOLIA_PRIVATE_KEY ? [SEPOLIA_PRIVATE_KEY] : [],
    },
  },

  // `npx hardhat verify --network sepolia <address>` publishes the source on Sepolia Etherscan.
  etherscan: { apiKey: ETHERSCAN_API_KEY },
  sourcify: { enabled: true },

  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};
