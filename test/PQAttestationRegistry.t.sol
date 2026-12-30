// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQAttestationRegistry} from "../contracts/PQAttestationRegistry.sol";
import {MockMLDSA} from "../contracts/MockMLDSA.sol";

interface Vm {
    function etch(address target, bytes calldata newRuntimeBytecode) external;
    function prank(address msgSender) external;
    function expectRevert(bytes4 revertData) external;
}

/// @dev Minimal Foundry tests without forge-std: plain asserts + cheatcodes.
contract PQAttestationRegistryTest {
    Vm constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    address constant PRECOMPILE = 0x786C617965720000000000000000000000000100;

    PQAttestationRegistry registry;
    MockMLDSA mock;
    bytes pk;
    bytes sig;
    bytes32 keyId;

    function setUp() public {
        registry = new PQAttestationRegistry();
        mock = new MockMLDSA();
        vm.etch(PRECOMPILE, address(mock).code);
        // The etched mock shares storage layout but not storage; write through
        // the precompile address so the registry sees it.
        mock = MockMLDSA(PRECOMPILE);

        pk = new bytes(1952);
        pk[0] = 0xAA;
        sig = new bytes(3309);
        sig[0] = 0xBB;
        keyId = keccak256(pk);
    }

    function _allow(bytes memory input) internal {
        mock.setValid(input, true);
    }

    function _register() internal {
        bytes32 digest = keccak256(abi.encodePacked(
            "PQ-REGISTER-V1", block.chainid, address(registry), keyId, keccak256(bytes("Robetz1487"))
        ));
        _allow(abi.encodePacked(pk, sig, digest));
        registry.registerKey(pk, "Robetz1487", sig);
    }

    function testRegisterAndAttest() public {
        _register();
        (address owner, , string memory handle, , bool revoked) = registry.keys(keyId);
        require(owner == address(this), "owner");
        require(keccak256(bytes(handle)) == keccak256(bytes("Robetz1487")), "handle");
        require(!revoked, "not revoked");

        bytes32 contentHash = keccak256("disclosure report v1");
        bytes32 metadataHash = keccak256("title+uri");
        bytes32 digest = registry.attestationDigest(keyId, contentHash, metadataHash);
        _allow(abi.encodePacked(pk, sig, digest));
        uint256 id = registry.attest(pk, contentHash, metadataHash, sig);
        require(id == 0 && registry.attestationCount() == 1, "count");
        (bytes32 k, bytes32 c, , , bool attRevoked) = registry.attestations(0);
        require(k == keyId && c == contentHash && !attRevoked, "stored");
        require(registry.attestationIdsOf(keyId).length == 1, "index");
    }

    function testRegisterRejectsBadSignature() public {
        // No _allow: mock returns 0, like the real precompile on a bad sig.
        vm.expectRevert(PQAttestationRegistry.InvalidPQSignature.selector);
        registry.registerKey(pk, "Robetz1487", sig);
    }

    function testAttestRejectsDuplicateAndRevokedKey() public {
        _register();
        bytes32 contentHash = keccak256("scan result");
        bytes32 metadataHash = bytes32(0);
        bytes32 digest = registry.attestationDigest(keyId, contentHash, metadataHash);
        _allow(abi.encodePacked(pk, sig, digest));
        registry.attest(pk, contentHash, metadataHash, sig);

        vm.expectRevert(PQAttestationRegistry.DuplicateAttestation.selector);
        registry.attest(pk, contentHash, metadataHash, sig);

        registry.revokeKey(keyId);
        bytes32 digest2 = registry.attestationDigest(keyId, keccak256("other"), metadataHash);
        _allow(abi.encodePacked(pk, sig, digest2));
        vm.expectRevert(PQAttestationRegistry.KeyIsRevoked.selector);
        registry.attest(pk, keccak256("other"), metadataHash, sig);
    }

    function testRevokeAttestationOwnerOnly() public {
        _register();
        bytes32 contentHash = keccak256("x");
        bytes32 digest = registry.attestationDigest(keyId, contentHash, bytes32(0));
        _allow(abi.encodePacked(pk, sig, digest));
        registry.attest(pk, contentHash, bytes32(0), sig);

        vm.prank(address(0xBEEF));
        vm.expectRevert(PQAttestationRegistry.NotKeyOwner.selector);
        registry.revokeAttestation(0);

        registry.revokeAttestation(0);
        (, , , , bool revoked) = registry.attestations(0);
        require(revoked, "revoked");
    }
}
