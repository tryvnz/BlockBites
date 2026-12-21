// =====================================================================================
//  Team BlockBites - js/app.js
//  Connects the HTML pages (Member 1) to the smart contract through js/web3.js (Member 2).
//  One file for all pages: it detects which page it is on from the forms it finds.
//
//    producer.html     create-batch-form, transfer-batch-form   -> Producer
//    authority.html    certify-batch-form                       -> Halal Authority
//    distributor.html  transit-form, transfer-batch-form        -> Distributor
//    retailer.html     arrival-form                             -> Retailer
//    consumer.html     verify-batch-form                        -> public, no wallet
// =====================================================================================

import * as BB from "./web3.js";

const $ = (id) => document.getElementById(id);

const PAGES = {
  producer:    { form: "create-batch-form",  role: BB.Role.Producer,       batches: "produced" },
  authority:   { form: "certify-batch-form", role: BB.Role.HalalAuthority, batches: "all" },
  distributor: { form: "transit-form",       role: BB.Role.Distributor,    batches: "owned" },
  retailer:    { form: "arrival-form",       role: BB.Role.Retailer,       batches: "owned" },
  consumer:    { form: "verify-batch-form",  role: null,                   batches: null },
};

const pageName = Object.keys(PAGES).find((p) => $(PAGES[p].form));
const page = PAGES[pageName];

let me = null;          // { address, role, roleName, chainId } once connected
let roleOk = false;     // connected wallet holds this page's role

// -------------------------------------------------------------------------------------
// Small DOM helpers
// -------------------------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

function setMessage(target, kind, ...parts) {
  if (!target) return;
  target.className = "transaction-message" + (kind ? ` is-${kind}` : "");
  target.replaceChildren(...parts.filter((x) => x != null));
}

function explorerLink(url, label) {
  return url ? el("a", { href: url, target: "_blank", rel: "noopener", text: label }) : null;
}

function addressNode(address, role) {
  if (!address) return document.createTextNode("—");
  const label = (role && role !== "None" ? `${role} · ` : "") + BB.shortAddress(address);
  const url = BB.addressUrl(address);
  const node = url
    ? el("a", { href: url, target: "_blank", rel: "noopener", text: label })
    : el("span", { text: label });
  node.title = address;
  return node;
}

function formatDate(d) {
  return d ? d.toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function halalBadge(certified) {
  return el("span", {
    class: certified ? "badge badge-halal" : "badge badge-pending",
    text: certified ? "Halal certified" : "Pending certification",
  });
}

function emptyRow(tbody, cols, text) {
  tbody.replaceChildren(el("tr", {}, el("td", { colspan: String(cols), class: "empty-state", text })));
}

// -------------------------------------------------------------------------------------
// Wallet panel (all portal pages)
// -------------------------------------------------------------------------------------

const connectBtn = $("connect-wallet");
const walletAddr = $("wallet-address");
const walletStatus = $("wallet-status");

function setWalletStatus(kind, text) {
  if (!walletStatus) return;
  walletStatus.className = "status-label" + (kind ? ` is-${kind}` : "");
  walletStatus.textContent = text;
}

function setFormsEnabled(enabled) {
  document.querySelectorAll("main form button[type=submit]").forEach((b) => {
    b.disabled = !enabled;
  });
}

async function renderWallet() {
  roleOk = false;

  if (!BB.hasWallet()) {
    walletAddr.textContent = "MetaMask is not installed in this browser.";
    setWalletStatus("error", "MetaMask not found");
    connectBtn.textContent = "Install MetaMask";
    connectBtn.onclick = () => window.open("https://metamask.io/download/", "_blank");
    setFormsEnabled(false);
    return;
  }

  if (!me) {
    walletAddr.textContent = "Not connected";
    setWalletStatus(null, "Disconnected");
    connectBtn.textContent = "Connect Wallet";
    setFormsEnabled(false);
    return;
  }

  const onNetwork = (await BB.getWalletChainId()) === BB.CHAIN_ID;
  walletAddr.replaceChildren(
    addressNode(me.address, null),
    document.createTextNode(` · ${me.roleName === "None" ? "no role registered" : me.roleName}`)
  );
  walletAddr.title = me.address;

  if (!onNetwork) {
    setWalletStatus("warning", `Wrong network`);
    connectBtn.textContent = `Switch to ${BB.TARGET.name}`;
    setFormsEnabled(false);
    return;
  }

  connectBtn.textContent = BB.shortAddress(me.address);
  if (me.role === page.role) {
    roleOk = true;
    setWalletStatus("connected", `Connected · ${me.roleName}`);
    setFormsEnabled(true);
  } else {
    const need = BB.ROLE_NAMES[page.role];
    setWalletStatus("warning", me.role === BB.Role.None ? "Not a registered stakeholder" : `Signed in as ${me.roleName}`);
    walletAddr.append(el("br"), el("span", { class: "role-hint", text: `Switch MetaMask to the ${need} account to use this portal.` }));
    setFormsEnabled(false);
  }
}

async function connect() {
  connectBtn.disabled = true;
  try {
    me = await BB.connectWallet();
  } catch (err) {
    setWalletStatus("error", "Connection failed");
    walletAddr.textContent = err.message;
  } finally {
    connectBtn.disabled = false;
  }
  await renderWallet();
  await loadBatches();
}

async function restoreWallet() {
  try {
    me = await BB.getExistingConnection();
  } catch (err) {
    me = null;
    walletAddr.textContent = BB.friendlyError(err);
  }
  await renderWallet();
}

// -------------------------------------------------------------------------------------
// Transactions
// -------------------------------------------------------------------------------------

const STAGE_TEXT = {
  "checking": "Checking with the smart contract…",
  "awaiting-signature": "Please confirm the transaction in MetaMask…",
};

/** Runs one write call, showing progress and the result under the form. */
async function runTx(form, messageEl, action, successText) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await action({
      onStatus: (stage, info) => {
        if (STAGE_TEXT[stage]) setMessage(messageEl, null, STAGE_TEXT[stage]);
        if (stage === "pending") {
          setMessage(messageEl, null, "Transaction sent. Waiting for the block to be mined… ",
            explorerLink(info.explorerUrl, "View on Etherscan"));
        }
      },
    });
    setMessage(messageEl, "success", `✓ ${successText} (block ${result.blockNumber}). `,
      explorerLink(result.explorerUrl, "View transaction"));
    form.reset();
    await loadBatches();
  } catch (err) {
    setMessage(messageEl, "error", err.message);
  } finally {
    button.disabled = !roleOk;
  }
}

function onSubmit(formId, handler) {
  const form = $(formId);
  if (!form) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    handler(form);
  });
}

function val(id) {
  return ($(id)?.value ?? "").trim();
}

function wireForms() {
  if (pageName === "producer") {
    onSubmit("create-batch-form", (f) => {
      const id = val("batch-id");
      runTx(f, $("create-message"),
        (o) => BB.createBatch(id, val("product-name"), val("batch-details"), val("quantity"), o),
        `Batch ${id} created`);
    });
    onSubmit("transfer-batch-form", (f) => {
      const id = val("transfer-batch-id");
      runTx(f, $("transfer-message"),
        (o) => BB.transferToDistributor(id, val("distributor-address"), o),
        `Batch ${id} transferred to the distributor`);
    });
  }

  if (pageName === "authority") {
    onSubmit("certify-batch-form", (f) => {
      const id = val("batch-id");
      runTx(f, $("certify-message"),
        (o) => BB.certifyBatch(id, val("cert-reference"), o),
        `Batch ${id} halal certified`);
    });
  }

  if (pageName === "distributor") {
    onSubmit("transit-form", (f) => {
      const id = val("batch-id");
      runTx(f, $("transit-message"), (o) => BB.updateStatusToInTransit(id, o), `Batch ${id} marked In Transit`);
    });
    onSubmit("transfer-batch-form", (f) => {
      const id = val("transfer-batch-id");
      runTx(f, $("transfer-message"),
        (o) => BB.transferToRetailer(id, val("retailer-address"), o),
        `Batch ${id} transferred to the retailer`);
    });
  }

  if (pageName === "retailer") {
    onSubmit("arrival-form", (f) => {
      const id = val("batch-id");
      runTx(f, $("arrival-message"), (o) => BB.updateStatusToAtRetailer(id, o), `Batch ${id} confirmed At Retailer`);
    });
  }
}

// -------------------------------------------------------------------------------------
// "My Batches" / "Registered Batches" table
// -------------------------------------------------------------------------------------

let loading = null;

async function loadBatches() {
  const tbody = $("batch-list");
  if (!tbody || !page.batches) return;
  if (loading) return loading;

  loading = (async () => {
    if (page.batches !== "all" && !me) {
      emptyRow(tbody, 5, "Connect your wallet to view your batches.");
      return;
    }
    emptyRow(tbody, 5, "Loading batches from the blockchain…");
    try {
      const ids = (await BB.getAllBatchIds()).reverse(); // newest first
      const batches = (await Promise.all(ids.map((id) => BB.getBatch(id)))).filter(Boolean);
      const mine = (a) => me && a && a.toLowerCase() === me.address.toLowerCase();
      const shown = batches.filter((b) =>
        page.batches === "all" ? true :
        page.batches === "produced" ? mine(b.producer) :
        mine(b.currentOwner)
      );
      // Halal Authority: batches still waiting for certification first.
      if (pageName === "authority") shown.sort((a, b) => Number(a.isHalalCertified) - Number(b.isHalalCertified));

      if (shown.length === 0) {
        emptyRow(tbody, 5, page.batches === "all" ? "No batches registered yet." : "No batches under this wallet yet.");
        return;
      }
      tbody.replaceChildren(...shown.map((b) => {
        const row = el("tr", { class: "clickable", title: "Click to use this Batch ID in the forms above" },
          el("td", { text: b.batchId }),
          el("td", { text: b.productName }),
          el("td", { text: b.quantity.toLocaleString("en-MY") }),
          el("td", {}, halalBadge(b.isHalalCertified)),
          el("td", { text: b.statusName }),
        );
        row.addEventListener("click", () => fillBatchId(b.batchId));
        return row;
      }));
    } catch (err) {
      emptyRow(tbody, 5, BB.friendlyError(err));
    }
  })();

  try { await loading; } finally { loading = null; }
}

function fillBatchId(id) {
  ["batch-id", "transfer-batch-id"].forEach((fid) => { if ($(fid)) $(fid).value = id; });
  const first = $("batch-id") || $("transfer-batch-id");
  first?.focus();
  first?.scrollIntoView({ behavior: "smooth", block: "center" });
}

// -------------------------------------------------------------------------------------
// Consumer verification page (no wallet)
// -------------------------------------------------------------------------------------

const RESULT_FIELDS = ["result-batch-id", "result-product-name", "result-quantity", "result-halal-status",
  "result-cert-reference", "result-status", "result-batch-details", "result-owner"];

function clearResult() {
  RESULT_FIELDS.forEach((id) => {
    $(id).textContent = "—";
  });
}

async function generateBatchQR() {
  const batchId = val("qr-batch-id");
  const container = $("batch-qrcode");
  const message = $("qr-message");
  const button = $("generate-qr");

  $("qr-section").hidden = true;
  container.replaceChildren();
  $("download-qr").removeAttribute("href");

  if (!batchId) {
    setMessage(message, "error", "Please enter a batch ID.");
    return;
  }

  button.disabled = true;
  setMessage(message, null, "Checking batch...");

  try {
    const batch = await BB.getBatch(batchId);

    if (!batch) {
      setMessage(message, "error", "Batch not found.");
      return;
    }

    const url = new URL(
      "https://tryvnz.github.io/BlockBites/consumer.html"
    );

    url.searchParams.set("batch", batch.batchId);

    new window.QRCode(container, {
      text: url.href,
      width: 256,
      height: 256
    });

    $("qr-link").href = url.href;

    const canvas = container.querySelector("canvas");

    $("download-qr").href = canvas.toDataURL("image/png");
    $("download-qr").download = batch.batchId + "-QR.png";

    $("qr-section").hidden = false;

    setMessage(message, "success", "QR code generated successfully.");

  } catch (error) {
    $("qr-section").hidden = true;
    setMessage(message, "error", BB.friendlyError(error));
  } finally {
    button.disabled = false;
  }
}

async function verify(batchId) {
  const msg = $("verify-message");
  const history = $("history-list");
  const id = batchId.trim();
  if (!id) return;

  const url = new URL(window.location.href);
  url.searchParams.set("batch", id);
  window.history.replaceState(null, "", url); // shareable / QR-friendly link

  setMessage(msg, null, "Reading the blockchain…");
  clearResult();
  emptyRow(history, 5, "Loading…");

  try {
    const view = await BB.getConsumerView(id);
    if (!view) {
      setMessage(msg, "error", `No batch with ID "${id}" is recorded on the blockchain. Check the ID printed on the pack.`);
      emptyRow(history, 5, "Search a batch to view its history.");
      return;
    }
    const { batch: b, history: steps, roleOf } = view;

    $("result-batch-id").textContent = b.batchId;
    $("result-product-name").textContent = b.productName;
    $("result-quantity").textContent = `${b.quantity.toLocaleString("en-MY")} packs`;
    $("result-halal-status").replaceChildren(halalBadge(b.isHalalCertified));
    $("result-cert-reference").textContent = b.isHalalCertified
      ? `${b.halalCertRef} (certified ${formatDate(b.certifiedAt)})`
      : "Not yet certified";
    $("result-status").textContent = b.statusName;
    $("result-batch-details").textContent = b.batchDetails || "—";
    $("result-owner").replaceChildren(addressNode(b.currentOwner, roleOf[b.currentOwner]));

    history.replaceChildren(...steps.map((h) => el("tr", {},
      el("td", { text: h.action }),
      el("td", {}, addressNode(h.actor, h.actorRole)),
      el("td", {}, addressNode(h.owner, h.ownerRole)),
      el("td", { text: h.statusName }),
      el("td", { text: formatDate(h.timestamp) }),
    )));

    setMessage(msg, b.isHalalCertified ? "success" : "warning",
      b.isHalalCertified
        ? `✓ Batch ${b.batchId} has a recorded JAKIM halal certification. `
        : `Batch ${b.batchId} is registered but has not been halal certified yet. `,
      explorerLink(BB.addressUrl(BB.CONTRACT_ADDRESS), "View contract on Etherscan"));
  } catch (err) {
    setMessage(msg, "error", BB.friendlyError(err));
    emptyRow(history, 5, "Search a batch to view its history.");
  }
}

// -------------------------------------------------------------------------------------
// Start-up
// -------------------------------------------------------------------------------------

async function start() {
  if (!page) return; // index.html: nothing to wire

  if (pageName === "consumer") {
    onSubmit("verify-batch-form", () => verify(val("batch-id")));
    const fromUrl = BB.getBatchIdFromUrl();
    if (fromUrl) {
      $("batch-id").value = fromUrl;
      verify(fromUrl);
    }
    return;
  }

  // Portal pages
  setFormsEnabled(false);
  wireForms();

  if (pageName === "producer") {
    $("generate-qr").addEventListener("click", generateBatchQR);
  }

  connectBtn.addEventListener("click", async () => {
    if (connectBtn.textContent.startsWith("Install")) return;
    await connect();
  });
  $("refresh-batches")?.addEventListener("click", loadBatches);

  BB.onWalletChange(async () => {
    await restoreWallet();
    await loadBatches();
  });

  await restoreWallet();
  await loadBatches();

  // Refresh the table when anything happens on-chain (another stakeholder acts).
  try {
    let timer;
    await BB.subscribeToEvents(() => {
      clearTimeout(timer);
      timer = setTimeout(loadBatches, 1500);
    });
  } catch {
    /* live updates are optional; the Refresh button still works */
  }
}

start();
