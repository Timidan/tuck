// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface IFactory {
    function create(string calldata, string calldata, address[] calldata, uint256[] calldata, uint256) external returns (address);
    function isComposite(address composite) external view returns (bool);
}

interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address owner) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IComposite is IERC20 {
    function mint(uint256 shares, address to, uint256[] calldata maxIn) external;
    function factory() external view returns (address);
    function assets() external view returns (address[] memory);
    function redeem(uint256 shares, address to, uint256 skipMask, uint256[] calldata minOut)
        external returns (uint256[] memory amountsOut);
}

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey calldata key, SwapParams calldata params, bytes calldata data) external returns (int256);
    function settle() external payable returns (uint256);
    function take(address token, address to, uint256 amount) external;
}

interface ICompositeZap {
    struct Buy {
        address composite;
        uint256 shares;
        PoolKey[][] routes;
        uint256[] maxSpend;
        address to;
        uint256 deadline;
    }

    function zapIn(Buy calldata buy) external payable returns (uint256[] memory spent);
}

/// @notice One-time shares expire. Vested shares unlock every 30 days and
/// never expire. Only their recipient can claim, open or redistribute them.
contract Tuck {
    uint8 private constant INTACT = 1;
    uint8 private constant OPENED = 2;
    uint8 private constant RETURNED = 3;
    uint8 private constant UNPACKED = 4;
    uint8 private constant SPLIT = 5;

    struct Payout {
        address sender;
        uint64 deadline;
        address composite;
        string note;
        address[] recipients;
        uint256[] amounts;
        uint8[] states; // 0 = not yet fully claimed
        uint64 start;
        uint8 periods;
        uint256[] claimed;
    }

    struct Plan {
        address composite;
        address[] recipients;
        uint256[] amounts;
        uint64 deadline;
        string note;
        bytes32 request;
        uint8 periods;
    }
    struct Purchase { IComposite basket; uint256 total; uint256 stable; uint256 budget; }
    struct Recipe { address inner; uint256 usdc; uint256 innerUnits; }
    mapping(address => Recipe) public recipes;
    mapping(uint256 => uint256) public parentOf;
    address public constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    IPoolManager public constant manager = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    bytes32 private pendingSwap;
    event Redistributed(uint256 indexed id, address indexed recipient, uint256 childId, uint256 shares);
    error InvalidRecipe();
    error InvalidSchedule();
    error NotAvailable();
    IFactory public constant factory = IFactory(0x8263E6DA770ee872c48A57E934Fc633f519205ab);
    ICompositeZap public constant zap = ICompositeZap(0x8D92c4691A737840C7555Fc00FbbB84df5190490);
    bytes32 private constant ZAP_CODE = 0x77962559d2828ae008943b02d6e27b71bd2e4dfc508d3d933e16928a5e7815d9;
    address private constant BEDROCK = 0x78688be7F30A2c57614eA3ac62ad48bCc8C69806;
    address private constant COMPUTE = 0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1;
    uint256 public count;
    mapping(address sender => mapping(bytes32 requestId => uint256 id)) public fundedByRequest;
    mapping(uint256 => Payout) private payouts;
    bool private busy;

    event Funded(uint256 indexed id, address indexed sender, address indexed composite, uint256 shares, bytes32 requestId);
    event HypePaid(uint256 indexed id, address indexed sender, uint256 spent, uint256 refunded);
    event ClaimFeesSent(uint256 indexed id, uint256 each, uint256 total);
    event Allocated(uint256 indexed id, address indexed recipient, uint256 shares);
    event Delivered(uint256 indexed id, address indexed recipient, address indexed asset, uint256 amount);
    event Claimed(uint256 indexed id, address indexed recipient, uint256 shares, bool open);
    event Reclaimed(uint256 indexed id, address indexed sender, uint256 shares);

    error UnknownPayout();
    error InvalidRequestId();
    error AlreadyFunded(uint256 id);
    error InvalidFactory();
    error NotComposite();
    error InvalidBatch();
    error InvalidRecipient();
    error DuplicateRecipient();
    error ZeroShares();
    error NoteTooLong();
    error Expired();
    error DeadlineTooFar();
    error NotExpired();
    error NotSender();
    error NotRecipient();
    error AlreadyClaimed();
    error NothingToReclaim();
    error InvalidMinimums();
    error TransferFailed();
    error ShortDelivery(address asset);
    error Reentered();
    error InvalidPurchase();
    error RefundFailed();

    constructor() {
        if (address(factory).code.length == 0) revert InvalidFactory();
    }

    function supported(address composite) public pure returns (bool) {
        return composite == BEDROCK
            || composite == 0xC76051eC06D24F434D8CcA2929c90af32fEE3a66 // MEGACAP
            || composite == COMPUTE
            || composite == 0x6b248CC3b33f9ca98bFe64FA2f46e18379c0CAA4; // ELON
    }

    modifier guarded() {
        if (busy) revert Reentered();
        busy = true;
        _;
        busy = false;
    }

    /// @param requestId A fresh nonzero identifier per payout. Retry the same
    /// payout with the original identifier, including after a wallet timeout.
    /// Any HYPE sent is divided equally among the recipients for their claim fees.
    function fund(
        address composite,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint64 deadline,
        string calldata note,
        bytes32 requestId
    ) external payable guarded returns (uint256 id) {
        uint256 total;
        (id, total) = _reserve(Plan(composite, recipients, amounts, deadline, note, requestId, 0));
        _moveShares(IERC20(composite), msg.sender, address(this), total);
        _shareFees(id, recipients);
    }

    // Only the pinned zap can return unspent HYPE during a purchase.
    receive() external payable {
        if (msg.sender != address(zap) || !busy) revert InvalidPurchase();
    }

    /// @notice Buy the exact allocation. maxSpend caps each asset separately, in
    /// the composite's asset order. claimFee is HYPE for each recipient's network
    /// fees. msg.value covers those fees first and the rest caps the purchase.
    function fundWithHype(
        address composite,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint64 deadline,
        string calldata note,
        bytes32 requestId,
        uint256[] calldata maxSpend,
        uint64 buyUntil,
        uint256 claimFee
    ) external payable guarded returns (uint256 id, uint256[] memory spent) {
        if (!supported(composite)) revert NotComposite();
        uint256 total;
        (id, total) = _reserve(Plan(composite, recipients, amounts, deadline, note, requestId, 0));
        uint256 budget = _budget(recipients.length, claimFee);
        spent = _purchase(Purchase(IComposite(composite), total, 0, budget), maxSpend, buyUntil);
        _refund(id, spent, budget, _sendFees(id, recipients, claimFee));
    }

    /// @notice An irrevocable stream releases equal cumulative fractions every 30 days.
    function fundVested(address composite, address[] calldata recipients, uint256[] calldata amounts,
        uint8 periods, string calldata note, bytes32 requestId) external payable guarded returns (uint256 id)
    {
        uint256 total;
        (id, total) = _reserve(Plan(composite, recipients, amounts, 0, note, requestId, periods));
        _moveShares(IERC20(composite), msg.sender, address(this), total);
        _shareFees(id, recipients);
    }

    /// @notice Set both recipe amounts to zero for an ordinary basket. Otherwise
    /// buy the inner shares and USDC separately. The last spend cap is for USDC.
    function fundPackage(
        address inner, address[] calldata recipients, uint256[] calldata amounts,
        uint64 deadline, string calldata note, bytes32 requestId, uint8 periods,
        uint256 usdcPerUnit, uint256 innerPerUnit, uint256[] calldata maxSpend, uint64 buyUntil, uint256 claimFee
    ) external payable guarded returns (uint256 id, uint256[] memory spent) {
        if (!supported(inner)) revert NotComposite();
        uint256 budget = _budget(recipients.length, claimFee);
        if (usdcPerUnit == 0 && innerPerUnit == 0) {
            uint256 total;
            (id, total) = _reserve(Plan(inner, recipients, amounts, deadline, note, requestId, periods));
            spent = _purchase(Purchase(IComposite(inner), total, 0, budget), maxSpend, buyUntil);
        } else {
            address outer;
            (outer, spent) = _custom(Recipe(inner, usdcPerUnit, innerPerUnit), amounts, maxSpend, buyUntil, budget);
            (id,) = _reserve(Plan(outer, recipients, amounts, deadline, note, requestId, periods));
        }
        _refund(id, spent, budget, _sendFees(id, recipients, claimFee));
    }

    function _custom(Recipe memory recipe, uint256[] calldata amounts, uint256[] calldata caps, uint64 until, uint256 budget)
        private returns (address outer, uint256[] memory spent)
    {
        if (recipe.usdc < 1e6 || recipe.innerUnits < 1e6 || recipe.usdc % 1000 != 0 ||
            recipe.innerUnits % 1000 != 0 || amounts.length > 50) revert InvalidRecipe();
        uint256 total;
        for (uint256 i; i < amounts.length; ++i) total += amounts[i];
        if (total < 1e18) revert InvalidRecipe();
        // Pay separately for the permanent lock of 0.001 first-share units.
        uint256 needed = (total + 1e15) * recipe.innerUnits / 1e18;
        uint256 stable = (total + 1e15) * recipe.usdc / 1e18;
        spent = _purchase(Purchase(IComposite(recipe.inner), needed, stable, budget), caps, until);
        outer = _package(recipe.inner, recipe.usdc, recipe.innerUnits, stable, needed, total);
    }

    function _purchase(Purchase memory buy, uint256[] calldata caps, uint64 until)
        private returns (uint256[] memory spent)
    {
        IComposite basket = buy.basket;
        uint256 total = buy.total;
        uint256 stable = buy.stable;
        uint256 budget = buy.budget;
        if (until < block.timestamp || until > block.timestamp + 10 minutes) revert InvalidPurchase();
        PoolKey[][] memory routes = _routes(address(basket), basket.assets());
        uint256 n = routes.length;
        if (address(zap).codehash != ZAP_CODE || caps.length != n + (stable > 0 ? 1 : 0)) revert InvalidPurchase();
        uint256 ceiling;
        for (uint256 i; i < caps.length; ++i) {
            if (caps[i] == 0 || caps[i] > budget) revert InvalidPurchase();
            ceiling += caps[i];
        }
        if (budget > ceiling) revert InvalidPurchase();
        uint256 held = basket.balanceOf(address(this));
        uint256 prior = address(this).balance - budget;
        uint256[] memory costs = zap.zapIn{value: budget}(
            ICompositeZap.Buy(address(basket), total, routes, caps[:n], address(this), until)
        );
        if (basket.balanceOf(address(this)) != held + total || costs.length != n) revert InvalidPurchase();
        spent = new uint256[](caps.length);
        uint256 paid;
        for (uint256 i; i < n; ++i) {
            if (costs[i] > caps[i]) revert InvalidPurchase();
            spent[i] = costs[i];
            paid += costs[i];
        }
        if (paid > budget || address(this).balance != prior + budget - paid) revert InvalidPurchase();
        if (stable != 0) {
            uint256 previous = IERC20(USDC).balanceOf(address(this));
            bytes memory order = abi.encode(stable, caps[n], budget - paid);
            pendingSwap = keccak256(order);
            spent[n] = abi.decode(manager.unlock(order), (uint256));
            if (pendingSwap != 0 || IERC20(USDC).balanceOf(address(this)) != previous + stable ||
                address(this).balance != prior + budget - paid - spent[n]) revert InvalidPurchase();
        }
    }

    // Native HYPE -> USDC, exact output on the fixed hookless v4 pool.
    // No user-controlled pool, callback destination or pre-existing funds.
    function unlockCallback(bytes calldata order) external returns (bytes memory) {
        if (msg.sender != address(manager) || !busy || pendingSwap != keccak256(order)) revert InvalidPurchase();
        pendingSwap = 0;
        (uint256 out, uint256 cap, uint256 remaining) = abi.decode(order, (uint256,uint256,uint256));
        if (out > uint256(uint128(type(int128).max))) revert InvalidPurchase();
        int256 delta = manager.swap(PoolKey(address(0), USDC, 3000, 60, address(0)),
            SwapParams(true, int256(out), 4295128740), "");
        if (delta >= 0 || int256(int128(delta)) != int256(out)) revert InvalidPurchase();
        uint256 cost = uint256(-(delta >> 128));
        if (cost > cap || cost > remaining || manager.settle{value: cost}() != cost) revert InvalidPurchase();
        manager.take(USDC, address(this), out);
        return abi.encode(cost);
    }

    function _package(address inner, uint256 usdcPerUnit, uint256 innerPerUnit,
        uint256 stable, uint256 needed, uint256 total) private returns (address outer)
    {
        uint256 i = inner < USDC ? 0 : 1;
        address[] memory tokens = new address[](2);
        tokens[i] = inner;
        tokens[1-i] = USDC;
        uint256[] memory amounts = new uint256[](2);
        amounts[i] = innerPerUnit;
        amounts[1-i] = usdcPerUnit;
        uint256 beforeInner = IERC20(inner).balanceOf(address(this));
        uint256 beforeUSDC = IERC20(USDC).balanceOf(address(this));
        _approvePair(inner, address(factory), innerPerUnit, usdcPerUnit);
        outer = factory.create("Tuck reward", "TUCK", tokens, amounts, 0);
        if (!factory.isComposite(outer) || IComposite(outer).factory() != address(factory)) revert NotComposite();
        amounts[i] = needed - innerPerUnit;
        amounts[1-i] = stable - usdcPerUnit;
        _approvePair(inner, outer, amounts[i], amounts[1-i]);
        IComposite(outer).mint(total - 999e15, address(this), amounts);
        if (IERC20(outer).balanceOf(address(this)) != total ||
            IERC20(inner).balanceOf(address(this)) != beforeInner - needed ||
            IERC20(USDC).balanceOf(address(this)) != beforeUSDC - stable) revert InvalidPurchase();
        recipes[outer] = Recipe(inner, usdcPerUnit, innerPerUnit);
    }

    function _approvePair(address inner, address spender, uint256 a, uint256 b) private {
        if (!IERC20(inner).approve(spender, a) || !IERC20(USDC).approve(spender, b)) revert TransferFailed();
    }

    // Claim fees are set aside before the purchase sees any HYPE.
    function _budget(uint256 recipients, uint256 claimFee) private view returns (uint256) {
        uint256 fees = recipients * claimFee;
        if (fees > msg.value) revert InvalidPurchase();
        return msg.value - fees;
    }

    // Runs after the shares are reserved, with the guard still up. A wallet that
    // refuses HYPE is skipped. Its claim fee goes back to the sender.
    function _sendFees(uint256 id, address[] calldata recipients, uint256 claimFee) private returns (uint256 unsent) {
        if (claimFee == 0) return 0;
        for (uint256 i; i < recipients.length; ++i) {
            address to = recipients[i];
            bool ok;
            // No return data is copied, so a recipient cannot inflate the sender's gas.
            assembly ("memory-safe") { ok := call(30000, to, claimFee, 0, 0, 0, 0) }
            if (!ok) unsent += claimFee;
        }
        emit ClaimFeesSent(id, claimFee, claimFee * recipients.length - unsent);
    }

    function _shareFees(uint256 id, address[] calldata recipients) private {
        if (msg.value % recipients.length != 0) revert InvalidPurchase();
        _return(_sendFees(id, recipients, msg.value / recipients.length));
    }

    function _return(uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert RefundFailed();
    }

    // msg.value = spent + refunded + the total in ClaimFeesSent.
    function _refund(uint256 id, uint256[] memory spent, uint256 budget, uint256 unsent) private {
        uint256 left = budget;
        for (uint256 i; i < spent.length; ++i) left -= spent[i];
        _return(left + unsent);
        emit HypePaid(id, msg.sender, budget - left, left + unsent);
    }

    // Immutable recipes, standard direct v4 pools and fixed indirect routes.
    // No caller-supplied hooks or third-party payment destination.
    function _routes(address composite, address[] memory assets) private pure returns (PoolKey[][] memory paths) {
        paths = new PoolKey[][](assets.length);
        for (uint256 i; i < assets.length; ++i) {
            if (composite == BEDROCK && i == 1) continue; // WHYPE is wrapped by the zap
            if (composite == BEDROCK && i == 0) {
                paths[i] = new PoolKey[](2);
                paths[i][0] = PoolKey(address(0), assets[2], 3000, 60, address(0)); // KNTQ
                paths[i][1] = PoolKey(assets[0], assets[2], 8388608, 200, 0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC);
            } else if (composite == COMPUTE && (i == 1 || i == 3)) {
                // HYPE -> USDC on v4, then EQANT or EQMU on Nest.
                address usdc = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
                address hook = i == 1 ? 0x2Ee5c05815C88f837864E7831B3AdF9680fD3dE3 : 0xc5Ca6d737d9598a7d5aC3F3d24819675f8503dE3;
                paths[i] = new PoolKey[](2);
                paths[i][0] = PoolKey(address(0), usdc, 3000, 60, address(0));
                paths[i][1] = PoolKey(assets[i], usdc, 8388608, 50, hook);
            } else {
                paths[i] = new PoolKey[](1);
                paths[i][0] = PoolKey(address(0), assets[i], 3000, 60, address(0));
            }
        }
    }

    // The pinned baskets' tokens, including assets of baskets other than the one
    // being paid. A recipient check should not depend on unrelated live token calls.
    function _catalogToken(address token) private pure returns (bool) {
        return token == USDC
            || token == 0x063F7Cc5339f92a5FD7BaF3D22233044FdA1F327 // MONTRA
            || token == 0xbA876237B0F021A6c6D852d6c26E107997cC5E81 // WHYPE
            || token == 0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0 // KNTQ
            || token == 0x11265018bF2d5a99fb71EFaE73aD670203C1dF44 // wNVDAx
            || token == 0x437c847644ff22Cbcf0eA56896aA25504Aad93b4 // wSPYx
            || token == 0x9039Ebd84eE2a0e198EB265E692390762995872C // wQQQx
            || token == 0x529F5B123D6782f0A09f59587Bc87D86aDC65652 // EQANT
            || token == 0x8264c91CedFE6CC078116083d5a3e198c16B1898 // EQSPCX
            || token == 0x85854E22a602FFF395240d0739D42E51f542018a // EQMU
            || token == 0x7559191F12413d122493Fe43dE6d0B4544C6579F; // EQTSLA
    }

    /// @notice Check the exact allocation as the sender before granting an allowance.
    /// Funding repeats these checks atomically, even if the client skipped this read.
    function validatePayout(Plan memory plan) public view returns (uint256 total) {
        address composite = plan.composite;
        address[] memory recipients = plan.recipients;
        uint256[] memory amounts = plan.amounts;
        uint64 deadline = plan.deadline;
        string memory note = plan.note;
        bytes32 requestId = plan.request;
        uint8 periods = plan.periods;
        if (requestId == bytes32(0)) revert InvalidRequestId();
        uint256 existing = fundedByRequest[msg.sender][requestId];
        if (existing != 0) revert AlreadyFunded(existing);

        uint256 n = recipients.length;
        if (n == 0 || n > 50 || amounts.length != n) revert InvalidBatch();
        if (periods == 0) {
            if (deadline <= block.timestamp) revert Expired();
            if (deadline > block.timestamp + 30 days) revert DeadlineTooFar();
        } else if (periods < 2 || periods > 12 || deadline != 0) revert InvalidSchedule();
        Recipe memory recipe = recipes[composite];
        if (bytes(note).length > 280) revert NoteTooLong();
        if ((!supported(composite) && recipe.inner == address(0)) || !factory.isComposite(composite) || IComposite(composite).factory() != address(factory)) {
            revert NotComposite();
        }

        uint256 step = _step(recipe);
        for (uint256 i; i < n; ++i) {
            address recipient = recipients[i];
            // Vested payouts cannot be recalled. Exclude known non-wallet destinations
            // without excluding smart accounts that can call Tuck.
            if (uint160(recipient) <= 0xffff || recipient == address(this)
                || recipient == msg.sender || _catalogToken(recipient) || recipient == address(manager)
                || recipient == address(factory) || recipient == address(zap)
                || factory.isComposite(recipient)) revert InvalidRecipient();
            if (amounts[i] == 0) revert ZeroShares();
            if (amounts[i] % step != 0 || amounts[i] / step < periods) revert InvalidRecipe();
            for (uint256 j; j < i; ++j) {
                if (recipients[j] == recipient) revert DuplicateRecipient();
            }
            total += amounts[i];
        }
    }

    // A failed purchase or transfer rolls back the whole reservation.
    function _reserve(Plan memory plan) private returns (uint256 id, uint256 total) {
        total = validatePayout(plan);
        uint256 n = plan.recipients.length;
        id = ++count;
        fundedByRequest[msg.sender][plan.request] = id;
        Payout storage payout = payouts[id];
        payout.sender = msg.sender;
        payout.composite = plan.composite;
        payout.deadline = plan.deadline;
        payout.note = plan.note;
        payout.recipients = plan.recipients;
        payout.amounts = plan.amounts;
        payout.states = new uint8[](n);
        payout.start = uint64(block.timestamp);
        payout.periods = plan.periods;
        payout.claimed = new uint256[](n);
        emit Funded(id, msg.sender, plan.composite, total, plan.request);
        for (uint256 i; i < n; ++i) emit Allocated(id, plan.recipients[i], plan.amounts[i]);
    }

    function getPayout(uint256 id) external view returns (
        address sender, address composite, uint64 deadline, string memory note,
        address[] memory recipients, uint256[] memory amounts, uint8[] memory states
    ) {
        Payout storage payout = _payout(id);
        return (payout.sender, payout.composite, payout.deadline, payout.note, payout.recipients, payout.amounts, payout.states);
    }

    function vesting(uint256 id) external view returns (uint64 start, uint8 periods, uint256[] memory claimed) {
        Payout storage p = _payout(id);
        return (p.start, p.periods, p.claimed);
    }

    /// @notice Claim an entire untouched allocation. Use claimAmount for installments.
    function claim(uint256 id, bool open, uint256[] calldata minimums) external guarded {
        Payout storage p = _payout(id);
        uint256 i = _recipient(p, 0);
        _claim(id, p, i, p.amounts[i], open ? OPENED : INTACT, minimums);
    }

    /// @notice Bind both ends of the reviewed range. Equal installments can have the same size.
    function claimAmount(uint256 id, uint256 expectedClaimed, uint256 shares, uint8 mode,
        uint256[] calldata minimums) external guarded
    {
        Payout storage p = _payout(id);
        _claim(id, p, _recipient(p, expectedClaimed), shares, mode, minimums);
    }

    function _recipient(Payout storage p, uint256 expectedClaimed) private view returns (uint256 i) {
        if (p.periods == 0 && block.timestamp >= p.deadline) revert Expired();
        while (i < p.recipients.length && p.recipients[i] != msg.sender) ++i;
        if (i == p.recipients.length) revert NotRecipient();
        if (p.states[i] != 0) revert AlreadyClaimed();
        if (p.claimed[i] != expectedClaimed) revert NotAvailable();
    }

    function _gcd(uint256 a, uint256 b) private pure returns (uint256) {
        while (b != 0) (a, b) = (b, a % b);
        return a;
    }

    // Keep every tranche exactly divisible into both underlying assets.
    function _step(Recipe memory r) private pure returns (uint256) {
        return r.inner == address(0) ? 1 : 1e18 / _gcd(_gcd(1e18, r.usdc), r.innerUnits);
    }

    function _consume(Payout storage p, uint256 i, uint256 shares, uint8 mode) private {
        uint256 vested = p.amounts[i];
        if (p.periods != 0) {
            uint256 elapsed = (block.timestamp - p.start) / 30 days;
            if (elapsed < p.periods) {
                uint256 step = _step(recipes[p.composite]);
                vested = vested * elapsed / p.periods / step * step;
            }
        }
        if (shares == 0 || shares != vested - p.claimed[i]) revert NotAvailable();
        p.claimed[i] = vested;
        if (vested == p.amounts[i]) p.states[i] = mode;
    }

    function _claim(uint256 id, Payout storage p, uint256 i, uint256 shares,
        uint8 mode, uint256[] calldata minimums) private
    {
        _consume(p, i, shares, mode);
        if (mode == OPENED) {
            _open(id, IComposite(p.composite), shares, minimums);
        } else if (mode == UNPACKED) {
            _unpack(id, IComposite(p.composite), shares, minimums);
        } else if (mode == INTACT && minimums.length == 0) {
            _moveShares(IERC20(p.composite), address(this), msg.sender, shares);
            emit Delivered(id, msg.sender, p.composite, shares);
        } else revert InvalidMinimums();
        emit Claimed(id, msg.sender, shares, mode != INTACT);
    }

    // The outer shares burn to escrow. Only this redemption's balance deltas
    // may leave it, even when other payouts hold the same inner basket.
    function _unpack(uint256 id, IComposite outer, uint256 shares, uint256[] calldata mins) private {
        Recipe memory recipe = recipes[address(outer)];
        address inner = recipe.inner;
        if (inner == address(0) || mins.length != 1 + IComposite(inner).assets().length || mins[0] == 0)
            revert InvalidMinimums();
        uint256 held = outer.balanceOf(address(this));
        uint256 stableBefore = IERC20(USDC).balanceOf(address(this));
        uint256 innerBefore = IERC20(inner).balanceOf(address(this));
        uint256[] memory floors = new uint256[](2);
        floors[inner < USDC ? 1 : 0] = mins[0];
        floors[inner < USDC ? 0 : 1] = shares * recipe.innerUnits / 1e18;
        outer.redeem(shares, address(this), 0, floors);
        uint256 stable = IERC20(USDC).balanceOf(address(this)) - stableBefore;
        uint256 amount = IERC20(inner).balanceOf(address(this)) - innerBefore;
        if (outer.balanceOf(address(this)) != held - shares || stable < mins[0]) revert TransferFailed();
        _checkBacking(recipe, shares, stable, amount);
        _moveShares(IERC20(USDC), address(this), msg.sender, stable);
        emit Delivered(id, msg.sender, USDC, stable);
        _open(id, IComposite(inner), amount, mins[1:]);
    }

    // The reviewed minimums can be stricter, but cannot waive the funded recipe.
    // _step ensures each allocation and installment contains whole base units.
    function _checkBacking(Recipe memory recipe, uint256 shares, uint256 stable, uint256 inner) private pure {
        if (stable < shares * recipe.usdc / 1e18) revert ShortDelivery(USDC);
        if (inner < shares * recipe.innerUnits / 1e18) revert ShortDelivery(recipe.inner);
    }

    /// @notice Reserve a recipient's entire unlocked portion for a new team.
    /// No share transfer or approval is needed. The new sender is the recipient.
    /// As in fund, any HYPE sent is divided equally for the team's claim fees.
    function redistribute(uint256 id, uint256 expectedClaimed, address[] calldata recipients, uint256[] calldata amounts,
        uint64 deadline, string calldata note, bytes32 requestId) external payable guarded returns (uint256 childId)
    {
        Payout storage p = _payout(id);
        uint256 i = _recipient(p, expectedClaimed);
        uint256 shares;
        (childId, shares) = _reserve(Plan(p.composite, recipients, amounts, deadline, note, requestId, 0));
        _consume(p, i, shares, SPLIT);
        parentOf[childId] = id;
        emit Redistributed(id, msg.sender, childId, shares);
        _shareFees(childId, recipients);
    }

    function reclaim(uint256 id) external guarded {
        Payout storage payout = _payout(id);
        if (msg.sender != payout.sender) revert NotSender();
        if (payout.periods != 0 || block.timestamp < payout.deadline) revert NotExpired();
        uint256 shares;
        for (uint256 i; i < payout.states.length; ++i) {
            if (payout.states[i] == 0) {
                payout.states[i] = RETURNED;
                shares += payout.amounts[i];
            }
        }
        if (shares == 0) revert NothingToReclaim();
        _moveShares(IERC20(payout.composite), address(this), msg.sender, shares);
        emit Delivered(id, msg.sender, payout.composite, shares);
        emit Reclaimed(id, msg.sender, shares);
    }

    function _payout(uint256 id) private view returns (Payout storage payout) {
        payout = payouts[id];
        if (payout.sender == address(0)) revert UnknownPayout();
    }

    // Every share movement must debit and credit exactly the allocation.
    // A transfer fee on either side would change the agreed payout.
    function _moveShares(IERC20 token, address from, address to, uint256 amount) private {
        uint256 fromBefore = token.balanceOf(from);
        uint256 toBefore = token.balanceOf(to);
        bool ok = from == address(this)
            ? token.transfer(to, amount)
            : token.transferFrom(from, to, amount);
        if (!ok || fromBefore < amount || token.balanceOf(from) != fromBefore - amount
            || token.balanceOf(to) != toBefore + amount) revert TransferFailed();
    }

    function _open(uint256 id, IComposite basket, uint256 shares, uint256[] calldata minimums) private {
        address[] memory assets = basket.assets();
        uint256 n = assets.length;
        if (n == 0 || minimums.length != n) revert InvalidMinimums();
        uint256 held = basket.balanceOf(address(this));
        uint256[] memory balances = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            if (minimums[i] == 0) revert InvalidMinimums();
            balances[i] = IERC20(assets[i]).balanceOf(msg.sender);
        }
        // Montra checks what left the basket. Check receipt too, since
        // constituent tokens can charge transfer fees. Never skip an asset.
        basket.redeem(shares, msg.sender, 0, minimums);
        if (held < shares || basket.balanceOf(address(this)) != held - shares) revert TransferFailed();
        for (uint256 i; i < n; ++i) {
            uint256 afterBalance = IERC20(assets[i]).balanceOf(msg.sender);
            if (afterBalance < balances[i] || afterBalance - balances[i] < minimums[i]) revert ShortDelivery(assets[i]);
            balances[i] = afterBalance - balances[i];
            emit Delivered(id, msg.sender, assets[i], balances[i]);
        }
        Recipe memory recipe = recipes[address(basket)];
        if (recipe.inner != address(0)) {
            uint256 j = recipe.inner < USDC ? 0 : 1;
            _checkBacking(recipe, shares, balances[1-j], balances[j]);
        }
    }
}
