// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Local stand-in for the X Layer ML-DSA precompile, for tests only.
/// @dev Etched at the precompile address in Foundry tests. It cannot do real
///      ML-DSA verification; instead the test registers the exact
///      keccak256(pk || sig || msg) inputs that should verify, mirroring the
///      precompile's input/output contract: 32-byte word 1 = valid, 0 = not.
contract MockMLDSA {
    mapping(bytes32 => bool) public validInputs;

    function setValid(bytes calldata input, bool valid) external {
        validInputs[keccak256(input)] = valid;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        uint256 result = validInputs[keccak256(input)] ? 1 : 0;
        return abi.encode(result);
    }
}
