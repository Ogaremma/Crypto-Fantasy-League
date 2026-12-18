// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Script, console2 } from "forge-std/Script.sol";
import { CompetitionEscrow } from "../src/CompetitionEscrow.sol";

/// @title ConfigureEscrowRoles
/// @notice Base Sepolia ONLY (chainId 84532) role initialization & Safe calldata generator for CompetitionEscrow.
/// @dev Two modes:
///      1. Safe multisig mode (default, SAFE_CALLDATA_ONLY=true): prints exact grantRole calldata to submit via Safe.
///      2. Direct hardware/EOA Super Admin broadcast mode (SAFE_CALLDATA_ONLY=false, run with --broadcast):
///         grants COMPETITION_ADMIN_ROLE, SETTLER_ROLE, and PAUSER_ROLE to dedicated operational addresses.
contract ConfigureEscrowRoles is Script {
    uint256 public constant BASE_SEPOLIA_CHAIN_ID = 84532;
    address public constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    function run() external {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "ConfigureEscrowRoles: Base Sepolia (84532) only");

        address escrowAddr = vm.envAddress("COMPETITION_ESCROW_ADDRESS");
        require(escrowAddr != address(0) && escrowAddr.code.length > 0, "ConfigureEscrowRoles: invalid escrow address");

        CompetitionEscrow escrow = CompetitionEscrow(escrowAddr);
        require(address(escrow.usdc()) == BASE_SEPOLIA_USDC, "ConfigureEscrowRoles: escrow USDC mismatch");

        address competitionAdmin = vm.envOr("ESCROW_COMPETITION_ADMIN", address(0));
        address settler = vm.envOr("ESCROW_SETTLER", address(0));
        address pauser = vm.envOr("ESCROW_PAUSER", address(0));
        bool calldataOnly = vm.envOr("SAFE_CALLDATA_ONLY", true);

        bytes32 compAdminRole = escrow.COMPETITION_ADMIN_ROLE();
        bytes32 settlerRole = escrow.SETTLER_ROLE();
        bytes32 pauserRole = escrow.PAUSER_ROLE();

        console2.log("=== CompetitionEscrow Role Configuration (Base Sepolia 84532) ===");
        console2.log("Escrow:", escrowAddr);
        console2.log("Mode SAFE_CALLDATA_ONLY:", calldataOnly);

        if (calldataOnly) {
            if (competitionAdmin != address(0)) {
                console2.log("Grant COMPETITION_ADMIN_ROLE to:", competitionAdmin);
                console2.logBytes(abi.encodeCall(escrow.grantRole, (compAdminRole, competitionAdmin)));
            }
            if (settler != address(0)) {
                console2.log("Grant SETTLER_ROLE to:", settler);
                console2.logBytes(abi.encodeCall(escrow.grantRole, (settlerRole, settler)));
            }
            if (pauser != address(0)) {
                console2.log("Grant PAUSER_ROLE to:", pauser);
                console2.logBytes(abi.encodeCall(escrow.grantRole, (pauserRole, pauser)));
            }
            return;
        }

        vm.startBroadcast();
        if (competitionAdmin != address(0) && !escrow.hasRole(compAdminRole, competitionAdmin)) {
            escrow.grantRole(compAdminRole, competitionAdmin);
        }
        if (settler != address(0) && !escrow.hasRole(settlerRole, settler)) {
            escrow.grantRole(settlerRole, settler);
        }
        if (pauser != address(0) && !escrow.hasRole(pauserRole, pauser)) {
            escrow.grantRole(pauserRole, pauser);
        }
        vm.stopBroadcast();

        if (competitionAdmin != address(0)) {
            require(escrow.hasRole(compAdminRole, competitionAdmin), "ConfigureEscrowRoles: COMPETITION_ADMIN_ROLE failed");
            console2.log("Verified COMPETITION_ADMIN_ROLE:", competitionAdmin);
        }
        if (settler != address(0)) {
            require(escrow.hasRole(settlerRole, settler), "ConfigureEscrowRoles: SETTLER_ROLE failed");
            console2.log("Verified SETTLER_ROLE:", settler);
        }
        if (pauser != address(0)) {
            require(escrow.hasRole(pauserRole, pauser), "ConfigureEscrowRoles: PAUSER_ROLE failed");
            console2.log("Verified PAUSER_ROLE:", pauser);
        }
    }
}
