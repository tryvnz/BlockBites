# Team BlockBites – Halal Supply Chain Tracking dApp

```
frontend/                 web front-end (Member 1 pages + Member 2 Web3 wiring)
  index.html, producer.html, authority.html, distributor.html, retailer.html, consumer.html
  css/style.css           (section 12 "Web3 States" added for wallet/transaction states)
  js/ui.js                navigation (Member 1)
  js/web3.js              ethers.js v6 bridge: MetaMask, Sepolia, reads, writes, error messages
  js/app.js               connects every form and table on the pages to js/web3.js
  js/config.js            contract address + ABI, WRITTEN BY deploy.js (do not edit by hand)
  assets/                 logo + hero image
hardhat/
  contracts/HalalSnackSupplyChain.sol   the smart contract (unchanged from Phase 1)
  test/                   13 automated tests
  scripts/deploy.js       deploys, saves deployments/<network>.json and frontend/js/config.js
  scripts/setup-roles.js  Admin registers the 4 stakeholder wallets from roles.config.json
  scripts/demo-flow.js    local rehearsal of the full journey
  hardhat.config.js, package.json, roles.config.json
```

> `frontend/js/config.js` in this zip points at a **local test chain**. Running the Sepolia
> deployment (step 4) overwrites it with the Sepolia address. Do this before the demo.

## 1. Install and test

Node.js 18+ required.

```bash
cd hardhat
npm install
npx hardhat test            # 13 passing
```

## 2. Five MetaMask accounts with Sepolia test ETH

Account 1 = Admin/deployer (~0.05 ETH), Accounts 2–5 = Producer, JAKIM, Distributor, Retailer
(a little each). Use accounts that hold only test ETH. Put the public addresses of Accounts 2–5
in `hardhat/roles.config.json`.

## 3. Secrets (stored outside the project folder)

```bash
npx hardhat vars set SEPOLIA_PRIVATE_KEY   # Account 1's private key
npx hardhat vars set SEPOLIA_RPC_URL       # optional (Alchemy/Infura); a public RPC is used otherwise
npx hardhat vars set ETHERSCAN_API_KEY     # optional, for step 5
```

## 4. Deploy to Sepolia and register roles

```bash
npm run deploy:sepolia      # prints address + Etherscan link, rewrites ../frontend/js/config.js
npm run roles:sepolia
```

## 5. (Optional) Verify the source on Etherscan

```bash
npx hardhat verify --network sepolia <CONTRACT_ADDRESS>
```

## 6. Run the front-end

The pages use ES modules, so they must be served over http, not opened as files:

```bash
cd ../frontend
npx serve .                 # or VS Code "Live Server", or: python -m http.server 5500
```

Open the printed address in Chrome with MetaMask. Each portal shows the connected wallet's role
and only enables its forms for the right account; switch accounts in MetaMask to move between
Producer → JAKIM → Distributor → Retailer. Click a row in a batch table to copy its Batch ID into
the forms. The Consumer page needs no wallet, and `consumer.html?batch=BB-2026-001` opens a batch
directly (use this link in QR codes).

For the demo or the report, the site can also be published as a static site (GitHub Pages,
Netlify, Vercel) so the Consumer page works from a phone.

## 7. Local rehearsal (no test ETH)

```bash
cd hardhat
npx hardhat node            # terminal 1
npm run deploy:local        # terminal 2 – points frontend/js/config.js at the local chain
npm run roles:local
npm run demo:local          # optional: runs the whole journey from the command line
```

Import the printed accounts #1–#4 into MetaMask and add the network
"Hardhat Local" (RPC `http://127.0.0.1:8545`, chain ID 31337) to click through the pages.
