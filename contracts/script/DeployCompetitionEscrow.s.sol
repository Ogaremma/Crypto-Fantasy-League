// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Script, console2 } from "forge-std/Script.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { CompetitionEscrow } from "../src/CompetitionEscrow.sol";

/// @title DeployCompetitionEscrow
/// @notice Base Sepolia ONLY (chainId 84532) deployment script for CompetitionEscrow.
/// @dev Strictly refuses Base Mainnet (8453) or any non-84532 chain and verifies native USDC address & 6 decimals.
///      DO NOT run without explicit approval and a multisig/hardware Super Admin address.
contract DeployCompetitionEscrow is Script {
    uint256 public constant BASE_SEPOLIA_CHAIN_ID = 84532;
    address public constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    function run() external returns (CompetitionEscrow deployed) {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "DeployCompetitionEscrow: Base Sepolia (84532) only");

        address usdcAddress = vm.envOr("BASE_SEPOLIA_USDC_ADDRESS", BASE_SEPOLIA_USDC);
        require(usdcAddress == BASE_SEPOLIA_USDC, "DeployCompetitionEscrow: must use native Base Sepolia USDC");
        require(usdcAddress.code.length > 0, "DeployCompetitionEscrow: USDC contract has no code on this chain");
        require(IERC20Metadata(usdcAddress).decimals() == 6, "DeployCompetitionEscrow: USDC decimals must be 6");

        address feeRecipient = vm.envAddress("PLATFORM_FEE_RECIPIENT");
        address superAdmin = vm.envAddress("ESCROW_SUPER_ADMIN");
        require(feeRecipient != address(0) && superAdmin != address(0), "DeployCompetitionEscrow: zero address");
        require(feeRecipient != usdcAddress && superAdmin != usdcAddress, "DeployCompetitionEscrow: cannot equal USDC");
        require(feeRecipient != superAdmin, "DeployCompetitionEscrow: feeRecipient and superAdmin must be distinct");

        bool superAdminIsContract = superAdmin.code.length > 0;
        bool allowEoaSuperAdmin = vm.envOr("ALLOW_EOA_SUPER_ADMIN", false);
        require(
            superAdminIsContract || allowEoaSuperAdmin,
            "DeployCompetitionEscrow: ESCROW_SUPER_ADMIN is an EOA; use a Safe multisig or set ALLOW_EOA_SUPER_ADMIN=true for hardware-wallet staging"
        );

        vm.startBroadcast();
        deployed = new CompetitionEscrow(usdcAddress, feeRecipient, superAdmin);
        vm.stopBroadcast();

        // Post-deployment invariants verified immediately against on-chain state
        require(address(deployed.usdc()) == BASE_SEPOLIA_USDC, "DeployCompetitionEscrow: post-check USDC mismatch");
        require(
            deployed.platformFeeRecipient() == feeRecipient,
            "DeployCompetitionEscrow: post-check feeRecipient mismatch"
        );
        require(
            deployed.hasRole(deployed.DEFAULT_ADMIN_ROLE(), superAdmin),
            "DeployCompetitionEscrow: post-check DEFAULT_ADMIN_ROLE missing"
        );
        require(
            deployed.hasRole(deployed.COMPETITION_ADMIN_ROLE(), superAdmin),
            "DeployCompetitionEscrow: post-check COMPETITION_ADMIN_ROLE missing"
        );
        require(
            deployed.hasRole(deployed.SETTLER_ROLE(), superAdmin),
            "DeployCompetitionEscrow: post-check SETTLER_ROLE missing"
        );
        require(
            deployed.hasRole(deployed.PAUSER_ROLE(), superAdmin),
            "DeployCompetitionEscrow: post-check PAUSER_ROLE missing"
        );
        require(!deployed.paused(), "DeployCompetitionEscrow: post-check contract should not start paused");

        console2.log("=== CompetitionEscrow Base Sepolia (84532) Deployment Complete ===");
        console2.log("CompetitionEscrow:", address(deployed));
        console2.log("Native USDC (6 dec):", usdcAddress);
        console2.log("Platform Fee Recipient:", feeRecipient);
        console2.log("Super Admin:", superAdmin);
        console2.log("Super Admin Is Contract (Safe):", superAdminIsContract);
    }
}
