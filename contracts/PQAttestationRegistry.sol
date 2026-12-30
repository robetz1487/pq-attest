// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQAttestationRegistry
/// @notice Post-quantum attestation registry for X Layer.
/// @dev Researchers register an ML-DSA-65 (FIPS 204) public key once, then
///      publish attestations: a content hash (e.g. a disclosure report hash
///      or a Bounty Terms Checker scan result) signed with their PQ key.
///      The contract verifies every signature on-chain through the X Layer
///      ML-DSA precompile at 0x786c...0100, so an attestation proves the
///      holder of the PQ key committed to that hash at that time, in a way
///      that stays verifiable after ECDSA is broken by a quantum computer.
///
///      Signed message format (32-byte digest, keeps precompile gas minimal):
///        keccak256(abi.encodePacked("PQ-ATTEST-V1", block.chainid,
///                                   address(this), attesterKeyId,
///                                   contentHash, metadataHash))
///      Binding chain id + registry address prevents cross-chain /
///      cross-registry replay.
contract PQAttestationRegistry {
    /// @notice X Layer ML-DSA-65 verify precompile.
    /// Input: pk(1952) || sig(3309) || msg. Output: 32-byte word, 1 = valid.
    address public constant ML_DSA_PRECOMPILE = 0x786C617965720000000000000000000000000100;
    uint256 public constant ML_DSA_PK_LEN = 1952;
    uint256 public constant ML_DSA_SIG_LEN = 3309;

    struct KeyRecord {
        address owner;        // EVM account that registered (pays gas)
        bytes32 publicKeyHash; // keccak256 of the 1952-byte ML-DSA public key
        string handle;        // e.g. "Robetz1487"
        uint64 registeredAt;
        bool revoked;
    }

    struct Attestation {
        bytes32 keyId;        // keccak256(publicKey)
        bytes32 contentHash;  // hash of the attested content
        bytes32 metadataHash; // hash of off-chain metadata (title, URI, ...)
        uint64 timestamp;
        bool revoked;
    }

    mapping(bytes32 => KeyRecord) public keys;
    Attestation[] public attestations;
    mapping(bytes32 => uint256[]) private _attestationsByKey;
    mapping(bytes32 => bool) private _seen; // keccak(keyId, contentHash, metadataHash)

    event KeyRegistered(bytes32 indexed keyId, address indexed owner, string handle);
    event KeyRevoked(bytes32 indexed keyId);
    event Attested(
        uint256 indexed id, bytes32 indexed keyId,
        bytes32 contentHash, bytes32 metadataHash, uint64 timestamp
    );
    event AttestationRevoked(uint256 indexed id);

    error BadPublicKeyLength();
    error BadSignatureLength();
    error KeyAlreadyRegistered();
    error KeyNotRegistered();
    error KeyIsRevoked();
    error NotKeyOwner();
    error InvalidPQSignature();
    error DuplicateAttestation();
    error NoSuchAttestation();

    /// @notice Register an ML-DSA-65 public key under a handle.
    /// @dev Proof of possession: caller must present a valid PQ signature
    ///      over the registration digest, so nobody can register a key they
    ///      do not control.
    function registerKey(bytes calldata publicKey, string calldata handle, bytes calldata signature)
        external
        returns (bytes32 keyId)
    {
        if (publicKey.length != ML_DSA_PK_LEN) revert BadPublicKeyLength();
        keyId = keccak256(publicKey);
        if (keys[keyId].registeredAt != 0) revert KeyAlreadyRegistered();

        bytes32 digest = keccak256(abi.encodePacked(
            "PQ-REGISTER-V1", block.chainid, address(this), keyId, keccak256(bytes(handle))
        ));
        if (!_verify(publicKey, signature, digest)) revert InvalidPQSignature();

        keys[keyId] = KeyRecord({
            owner: msg.sender,
            publicKeyHash: keyId,
            handle: handle,
            registeredAt: uint64(block.timestamp),
            revoked: false
        });
        emit KeyRegistered(keyId, msg.sender, handle);
    }

    /// @notice Publish an attestation signed with a registered PQ key.
    /// @dev Anyone may submit (relayer-friendly); validity comes from the
    ///      PQ signature, not from msg.sender.
    function attest(
        bytes calldata publicKey,
        bytes32 contentHash,
        bytes32 metadataHash,
        bytes calldata signature
    ) external returns (uint256 id) {
        if (publicKey.length != ML_DSA_PK_LEN) revert BadPublicKeyLength();
        bytes32 keyId = keccak256(publicKey);
        KeyRecord storage rec = keys[keyId];
        if (rec.registeredAt == 0) revert KeyNotRegistered();
        if (rec.revoked) revert KeyIsRevoked();

        bytes32 seenKey = keccak256(abi.encodePacked(keyId, contentHash, metadataHash));
        if (_seen[seenKey]) revert DuplicateAttestation();

        bytes32 digest = attestationDigest(keyId, contentHash, metadataHash);
        if (!_verify(publicKey, signature, digest)) revert InvalidPQSignature();

        _seen[seenKey] = true;
        id = attestations.length;
        attestations.push(Attestation({
            keyId: keyId,
            contentHash: contentHash,
            metadataHash: metadataHash,
            timestamp: uint64(block.timestamp),
            revoked: false
        }));
        _attestationsByKey[keyId].push(id);
        emit Attested(id, keyId, contentHash, metadataHash, uint64(block.timestamp));
    }

    /// @notice The exact digest a PQ key must sign for an attestation.
    function attestationDigest(bytes32 keyId, bytes32 contentHash, bytes32 metadataHash)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(
            "PQ-ATTEST-V1", block.chainid, address(this), keyId, contentHash, metadataHash
        ));
    }

    /// @notice Revoke a key (owner only). Existing attestations stay readable.
    function revokeKey(bytes32 keyId) external {
        KeyRecord storage rec = keys[keyId];
        if (rec.registeredAt == 0) revert KeyNotRegistered();
        if (rec.owner != msg.sender) revert NotKeyOwner();
        rec.revoked = true;
        emit KeyRevoked(keyId);
    }

    /// @notice Revoke one attestation (key owner only).
    function revokeAttestation(uint256 id) external {
        if (id >= attestations.length) revert NoSuchAttestation();
        Attestation storage att = attestations[id];
        if (keys[att.keyId].owner != msg.sender) revert NotKeyOwner();
        att.revoked = true;
        emit AttestationRevoked(id);
    }

    function attestationCount() external view returns (uint256) {
        return attestations.length;
    }

    function attestationIdsOf(bytes32 keyId) external view returns (uint256[] memory) {
        return _attestationsByKey[keyId];
    }

    /// @dev Call the ML-DSA precompile. A staticcall to an address without
    ///      the precompile (other chains / local tests without a mock)
    ///      succeeds with empty returndata, so length is checked explicitly.
    function _verify(bytes calldata publicKey, bytes calldata signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (signature.length != ML_DSA_SIG_LEN) revert BadSignatureLength();
        bytes memory input = abi.encodePacked(publicKey, signature, digest);
        (bool ok, bytes memory out) = ML_DSA_PRECOMPILE.staticcall(input);
        if (!ok || out.length != 32) return false;
        return abi.decode(out, (uint256)) == 1;
    }
}
