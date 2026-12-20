// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * =====================================================================================
 *  Team BlockBites - Halal Supply Chain Tracking dApp (Phase 1: Smart Contract Backend)
 *  Product modelled : Halal Spiced Potato Chips (150g packs) by BiteCraft Foods Sdn. Bhd.
 *  Halal Authority  : JAKIM (Department of Islamic Development Malaysia)
 *  Course           : BICS 4336 / CSCI 4312 - Blockchain & Applications
 *  Contract author  : Sherina Aleeyah
 * =====================================================================================
 *
 *  PURPOSE
 *  Records processed-snack batches, their halal certification, custody transfers and
 *  lifecycle status on Ethereum. Every state change emits an event AND is stored in an
 *  on-chain history log, so the full journey of a batch can be rebuilt at any time.
 *
 *  BATCH LIFECYCLE (strictly linear - no skipping, no going back)
 *      Created  ->  Certified  ->  In Transit  ->  At Retailer
 *      (Producer)   (JAKIM)        (Distributor)   (Retailer)
 *
 *  ENUM VALUES (Remix shows enums as numbers)
 *      Role   : 0 = None, 1 = Producer, 2 = HalalAuthority, 3 = Distributor, 4 = Retailer
 *      Status : 0 = Created, 1 = Certified, 2 = InTransit, 3 = AtRetailer
 *
 *  PHASE 1 COMPLETION STATUS
 *  -------------------------------------------------------------------------------------
 *  Function                    | Who can call            | Phase 1
 *  -------------------------------------------------------------------------------------
 *  assignRole                  | Admin                   | COMPLETED
 *  revokeRole                  | Admin                   | COMPLETED
 *  createBatch                 | Producer                | COMPLETED
 *  certifyBatch                | Halal Authority         | COMPLETED
 *  transferToDistributor       | Producer (batch owner)  | COMPLETED
 *  updateStatusToInTransit     | Distributor (owner)     | COMPLETED
 *  transferToRetailer          | Distributor (owner)     | COMPLETED
 *  updateStatusToAtRetailer    | Retailer (owner)        | COMPLETED
 *  getBatch                    | Anyone (read-only)      | COMPLETED
 *  verifyHalalStatus           | Anyone (read-only)      | COMPLETED
 *  getBatchHistory             | Anyone (read-only)      | COMPLETED
 *  getAllBatchIds / getTotalBatches / isBatchRegistered / getRoleName | Anyone | COMPLETED
 *  -------------------------------------------------------------------------------------
 *  PLANNED FOR PHASE 2 (not in this contract yet): web front-end, MetaMask + ethers.js
 *  integration, Sepolia testnet deployment, QR-code lookup by Batch ID, and optional
 *  IPFS storage of the halal certificate document.
 * =====================================================================================
 */
contract HalalSnackSupplyChain {

    // ---------------------------------------------------------------------------------
    // 1. DATA TYPES
    // ---------------------------------------------------------------------------------

    /// Supply-chain roles. Each wallet holds at most ONE role (separation of duties,
    /// e.g. a Producer can never certify its own batch).
    enum Role { None, Producer, HalalAuthority, Distributor, Retailer }

    /// Lifecycle stages of a batch, in the only order they are allowed to happen.
    enum Status { Created, Certified, InTransit, AtRetailer }

    /// Full record of one production batch.
    struct Batch {
        string  batchId;          // unique ID, e.g. "BB-2026-001"
        string  productName;      // e.g. "Halal Spiced Potato Chips 150g"
        string  batchDetails;     // free text, e.g. "Production line 2, Bangi factory"
        uint256 quantity;         // number of packs in the batch
        address producer;         // wallet that created the batch
        address currentOwner;     // wallet that currently has custody
        Status  status;           // current lifecycle stage
        bool    isHalalCertified; // true once JAKIM has certified it
        string  halalCertRef;     // e.g. "JAKIM-HALAL-2026-SNK-001"
        address certifiedBy;      // Halal Authority wallet that certified it
        uint256 createdAt;        // block timestamp of creation
        uint256 certifiedAt;      // block timestamp of certification (0 if not yet)
        uint256 lastUpdated;      // block timestamp of the latest change
        bool    exists;           // used to detect duplicate / non-existent batches
    }

    /// One step in a batch's journey (stored on-chain so it can be read without events).
    struct HistoryEntry {
        string  action;           // human-readable description of what happened
        address actor;            // wallet that performed the action
        address owner;            // owner of the batch AFTER the action
        Status  status;           // status of the batch AFTER the action
        uint256 timestamp;        // when it happened
    }

    // ---------------------------------------------------------------------------------
    // 2. STATE VARIABLES
    // ---------------------------------------------------------------------------------

    address public admin;                                   // deployer; registers roles
    mapping(address => Role) public roles;                  // wallet -> role
    mapping(string => Batch) private batches;               // batchId -> batch record
    mapping(string => HistoryEntry[]) private batchHistory; // batchId -> journey log
    string[] private batchIds;                              // list of all batch IDs

    // ---------------------------------------------------------------------------------
    // 3. EVENTS (used by the Phase 2 front-end to rebuild each batch's journey)
    // ---------------------------------------------------------------------------------

    event RoleAssigned(address indexed account, Role role, address indexed assignedBy);
    event RoleRevoked(address indexed account, Role previousRole, address indexed revokedBy);

    event BatchCreated(
        string batchId,
        string productName,
        uint256 quantity,
        address indexed producer,
        uint256 timestamp
    );

    event BatchCertified(
        string batchId,
        string halalCertRef,
        address indexed halalAuthority,
        uint256 timestamp
    );

    event BatchTransferred(
        string batchId,
        address indexed from,
        address indexed to,
        Role toRole,
        uint256 timestamp
    );

    event StatusUpdated(
        string batchId,
        Status oldStatus,
        Status newStatus,
        address indexed updatedBy,
        uint256 timestamp
    );

    // ---------------------------------------------------------------------------------
    // 4. MODIFIERS (reusable access-control and validation checks)
    // ---------------------------------------------------------------------------------

    /// Only the contract administrator (deployer) may continue.
    modifier onlyAdmin() {
        require(msg.sender == admin, "Access denied: caller is not the admin");
        _;
    }

    /// Only a wallet holding the given role may continue (Role-Based Access Control).
    modifier onlyRole(Role _role) {
        if (roles[msg.sender] != _role) {
            revert(string.concat("Access denied: caller is not a registered ", _roleName(_role)));
        }
        _;
    }

    /// The batch must already be registered.
    modifier batchExists(string memory _batchId) {
        require(batches[_batchId].exists, "Batch does not exist");
        _;
    }

    /// Only the wallet that currently holds custody of the batch may continue.
    modifier onlyBatchOwner(string memory _batchId) {
        require(
            batches[_batchId].currentOwner == msg.sender,
            "Access denied: caller is not the current owner of this batch"
        );
        _;
    }

    // ---------------------------------------------------------------------------------
    // 5. CONSTRUCTOR
    // ---------------------------------------------------------------------------------

    /// The account that deploys the contract becomes the admin.
    constructor() {
        admin = msg.sender;
    }

    // ---------------------------------------------------------------------------------
    // 6. ROLE MANAGEMENT (Admin)                                    [PHASE 1 - COMPLETED]
    // ---------------------------------------------------------------------------------

    /// Registers a wallet as Producer (1), HalalAuthority (2), Distributor (3) or Retailer (4).
    function assignRole(address _account, Role _role) public onlyAdmin {
        require(_account != address(0), "Invalid address: zero address");
        require(_role != Role.None, "Invalid role: use revokeRole to remove a role");
        require(roles[_account] == Role.None, "Account already has a role");

        roles[_account] = _role;
        emit RoleAssigned(_account, _role, msg.sender);
    }

    /// Removes a wallet's role (e.g. a distributor contract has ended).
    function revokeRole(address _account) public onlyAdmin {
        Role previousRole = roles[_account];
        require(previousRole != Role.None, "Account has no role to revoke");

        roles[_account] = Role.None;
        emit RoleRevoked(_account, previousRole, msg.sender);
    }

    // ---------------------------------------------------------------------------------
    // 7. CORE LIFECYCLE FUNCTIONS                                   [PHASE 1 - COMPLETED]
    // ---------------------------------------------------------------------------------

    /// UC1 - Producer registers a new snack batch. Status becomes Created.
    function createBatch(
        string memory _batchId,
        string memory _productName,
        string memory _batchDetails,
        uint256 _quantity
    ) public onlyRole(Role.Producer) {
        require(bytes(_batchId).length > 0, "Batch ID cannot be empty");
        require(!batches[_batchId].exists, "Batch ID already exists");
        require(bytes(_productName).length > 0, "Product name cannot be empty");
        require(_quantity > 0, "Quantity must be greater than zero");

        Batch storage b = batches[_batchId];
        b.batchId = _batchId;
        b.productName = _productName;
        b.batchDetails = _batchDetails;
        b.quantity = _quantity;
        b.producer = msg.sender;
        b.currentOwner = msg.sender;
        b.status = Status.Created;
        b.isHalalCertified = false;
        b.createdAt = block.timestamp;
        b.lastUpdated = block.timestamp;
        b.exists = true;

        batchIds.push(_batchId);
        _recordHistory(_batchId, "Batch created by Producer");
        emit BatchCreated(_batchId, _productName, _quantity, msg.sender, block.timestamp);
    }

    /// UC2 - Halal Authority (JAKIM) certifies a batch. Can only happen ONCE per batch.
    function certifyBatch(string memory _batchId, string memory _halalCertRef)
        public
        onlyRole(Role.HalalAuthority)
        batchExists(_batchId)
    {
        Batch storage b = batches[_batchId];
        require(!b.isHalalCertified, "Batch is already halal certified");
        require(bytes(_halalCertRef).length > 0, "Halal certificate reference cannot be empty");

        b.isHalalCertified = true;
        b.halalCertRef = _halalCertRef;
        b.certifiedBy = msg.sender;
        b.certifiedAt = block.timestamp;
        b.status = Status.Certified;
        b.lastUpdated = block.timestamp;

        _recordHistory(_batchId, "Batch halal certified by Halal Authority");
        emit BatchCertified(_batchId, _halalCertRef, msg.sender, block.timestamp);
    }

    /// UC3 - Producer (current owner) hands a CERTIFIED batch to a registered Distributor.
    function transferToDistributor(string memory _batchId, address _distributor)
        public
        onlyRole(Role.Producer)
        batchExists(_batchId)
        onlyBatchOwner(_batchId)
    {
        Batch storage b = batches[_batchId];
        require(b.isHalalCertified, "Batch must be halal certified before transfer");
        require(roles[_distributor] == Role.Distributor, "Recipient is not a registered Distributor");

        address previousOwner = b.currentOwner;
        b.currentOwner = _distributor;
        b.lastUpdated = block.timestamp;

        _recordHistory(_batchId, "Custody transferred from Producer to Distributor");
        emit BatchTransferred(_batchId, previousOwner, _distributor, Role.Distributor, block.timestamp);
    }

    /// UC4 - Distributor (current owner) marks the batch as In Transit.
    function updateStatusToInTransit(string memory _batchId)
        public
        onlyRole(Role.Distributor)
        batchExists(_batchId)
        onlyBatchOwner(_batchId)
    {
        Batch storage b = batches[_batchId];
        require(
            b.status == Status.Certified,
            "Invalid status change: batch must be Certified before In Transit"
        );

        Status oldStatus = b.status;
        b.status = Status.InTransit;
        b.lastUpdated = block.timestamp;

        _recordHistory(_batchId, "Status updated to In Transit by Distributor");
        emit StatusUpdated(_batchId, oldStatus, Status.InTransit, msg.sender, block.timestamp);
    }

    /// UC5 - Distributor (current owner) hands an IN-TRANSIT batch to a registered Retailer.
    function transferToRetailer(string memory _batchId, address _retailer)
        public
        onlyRole(Role.Distributor)
        batchExists(_batchId)
        onlyBatchOwner(_batchId)
    {
        Batch storage b = batches[_batchId];
        require(b.status == Status.InTransit, "Batch must be In Transit before transfer to Retailer");
        require(roles[_retailer] == Role.Retailer, "Recipient is not a registered Retailer");

        address previousOwner = b.currentOwner;
        b.currentOwner = _retailer;
        b.lastUpdated = block.timestamp;

        _recordHistory(_batchId, "Custody transferred from Distributor to Retailer");
        emit BatchTransferred(_batchId, previousOwner, _retailer, Role.Retailer, block.timestamp);
    }

    /// UC6 - Retailer (current owner) confirms the batch has arrived At Retailer.
    function updateStatusToAtRetailer(string memory _batchId)
        public
        onlyRole(Role.Retailer)
        batchExists(_batchId)
        onlyBatchOwner(_batchId)
    {
        Batch storage b = batches[_batchId];
        require(
            b.status == Status.InTransit,
            "Invalid status change: batch must be In Transit before At Retailer"
        );

        Status oldStatus = b.status;
        b.status = Status.AtRetailer;
        b.lastUpdated = block.timestamp;

        _recordHistory(_batchId, "Status updated to At Retailer by Retailer");
        emit StatusUpdated(_batchId, oldStatus, Status.AtRetailer, msg.sender, block.timestamp);
    }

    // ---------------------------------------------------------------------------------
    // 8. READ-ONLY FUNCTIONS (Consumer verification - no role needed, no gas when
    //    called directly)                                           [PHASE 1 - COMPLETED]
    // ---------------------------------------------------------------------------------

    /// UC7 - Returns the full batch record.
    function getBatch(string memory _batchId)
        public
        view
        batchExists(_batchId)
        returns (Batch memory)
    {
        return batches[_batchId];
    }

    /// UC7 - Quick consumer check: is this batch halal, which certificate, where is it now?
    function verifyHalalStatus(string memory _batchId)
        public
        view
        batchExists(_batchId)
        returns (
            bool isHalalCertified,
            string memory halalCertRef,
            string memory currentStatus,
            address currentOwner
        )
    {
        Batch storage b = batches[_batchId];
        return (b.isHalalCertified, b.halalCertRef, _statusName(b.status), b.currentOwner);
    }

    /// UC7 - Returns every recorded step of the batch's journey, oldest first.
    function getBatchHistory(string memory _batchId)
        public
        view
        batchExists(_batchId)
        returns (HistoryEntry[] memory)
    {
        return batchHistory[_batchId];
    }

    /// Returns true if a batch ID has been registered.
    function isBatchRegistered(string memory _batchId) public view returns (bool) {
        return batches[_batchId].exists;
    }

    /// Returns the number of batches registered so far.
    function getTotalBatches() public view returns (uint256) {
        return batchIds.length;
    }

    /// Returns all registered batch IDs (useful for the Phase 2 dashboard).
    function getAllBatchIds() public view returns (string[] memory) {
        return batchIds;
    }

    /// Returns a wallet's role as readable text, e.g. "Distributor".
    function getRoleName(address _account) public view returns (string memory) {
        return _roleName(roles[_account]);
    }

    // ---------------------------------------------------------------------------------
    // 9. INTERNAL HELPERS
    // ---------------------------------------------------------------------------------

    /// Appends one step to a batch's on-chain history log.
    function _recordHistory(string memory _batchId, string memory _action) internal {
        Batch storage b = batches[_batchId];
        batchHistory[_batchId].push(
            HistoryEntry({
                action: _action,
                actor: msg.sender,
                owner: b.currentOwner,
                status: b.status,
                timestamp: block.timestamp
            })
        );
    }

    /// Converts a Status enum to readable text.
    function _statusName(Status _status) internal pure returns (string memory) {
        if (_status == Status.Created) return "Created";
        if (_status == Status.Certified) return "Certified";
        if (_status == Status.InTransit) return "In Transit";
        return "At Retailer";
    }

    /// Converts a Role enum to readable text.
    function _roleName(Role _role) internal pure returns (string memory) {
        if (_role == Role.Producer) return "Producer";
        if (_role == Role.HalalAuthority) return "Halal Authority";
        if (_role == Role.Distributor) return "Distributor";
        if (_role == Role.Retailer) return "Retailer";
        return "None";
    }
}