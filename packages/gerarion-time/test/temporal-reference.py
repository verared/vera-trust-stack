# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 verared contributors
"""Read-only Python oracle for P2-B; production reference sources remain unchanged."""
import base64
import copy
import hashlib
import json
from pathlib import Path
import sys

from gerarion.gst import v2
from gerarion.gst.adapters import HybridSigner
from gerarion.gst.adapters import HybridVerifier
from gerarion.gst.envelope import gst_v2_message
from gerarion.gst.jcs import dumps_bytes
from gerarion.gts import roughtime as rt
from gerarion.interop.profiles import instant_to_rfc3339
from gerarion.tcj import tai
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

source = (Path(__file__).parent / "fixtures/gst-v2-receipt.mjs").read_text()
base = json.loads(source.split("export const envelope = ", 1)[1].split(";\nexport const trustedIssuers", 1)[0])
# Vary signature hex case (not signature bytes) to freeze a genuine nonce containing 0x0a.
original = base["sigs"]["sigs"]["ed25519"]
for mask in range(4096):
    letters = 0
    changed = []
    for char in original:
        if char in "abcdef":
            changed.append(char.upper() if (mask >> letters) & 1 else char)
            letters += 1
        else:
            changed.append(char)
    base["sigs"]["sigs"]["ed25519"] = "".join(changed)
    nonce = hashlib.sha256(dumps_bytes(base)).digest()
    if b"\x0a" in nonce:
        break
else:
    raise RuntimeError("no newline nonce fixture found")

midpoint = instant_to_rfc3339(base["ins"] - 2)
private = b"W" * 32
def witness_receipt(expected):
    receipt = rt.make_receipt(expected, midpoint, 2, private)
    # Read-only reference make_receipt can emit S >= L (missing final sum modulus).
    # Use an independent RFC 8032 signer, never weaken the production verifier.
    receipt["sig_b64"] = base64.b64encode(Ed25519PrivateKey.from_private_bytes(private).sign(
        base64.b64decode(receipt["signed_b64"]))).decode("ascii")
    return receipt

anchor = witness_receipt(nonce)
verified = rt.verify_receipt(anchor, [anchor["pubkey_b64"]], expected_nonce=nonce)
assert verified["ok"]
entries = [{"fromUnixSeconds": str(epoch), "taiMinusUtcSeconds": offset} for epoch, offset in tai.TAI_MINUS_UTC_TABLE]
preimage = {"id": tai.TAI_UTC_TABLE_VERSION, "smearPolicy": "reject",
            "validUntilUnixSeconds": str(tai.TAI_UTC_VALID_UNTIL_UNIX), "entries": entries}
table_digest = "sha256:" + hashlib.sha256(dumps_bytes(preimage)).hexdigest()
metadata = {"edSignature": base["sigs"]["sigs"]["ed25519"], "nonceHex": nonce.hex(),
            "anchorProof": anchor, "tableDigest": table_digest, "entries": entries,
            "evaluationUnixSeconds": str(tai.unix_from_instant(base["ins"]) + 30),
            "window": [str(x) for x in verified["window"]],
            "signedHex": base64.b64decode(anchor["signed_b64"]).hex()}
if sys.argv[1:] == ["--fixture"]:
    print(json.dumps(metadata, indent=2))
    raise SystemExit

signer = HybridSigner(seed_classical=b"E" * 32, seed_pqc=b"S" * 32)
registry = v2.KeyRegistry()
registry.register_signer(issuer=base["issuer"], kid=base["kid"], signer=signer)
vectors = []
for name, delta, nanos, offset in [("equal", 0, 0, 0), ("above_one_ns", 0, 1, 0), ("below_one_ns", -1, 999999999, 0),
                                  ("offset_plus24", 0, 0, 86400), ("offset_minus24", 0, 0, -86400)]:
    env = copy.deepcopy(base)
    if delta or nanos or offset:
        env["ins"] += delta
        from gerarion.core import calendar as cal, format as fmt
        date, hour, minute, second = cal.parts_from_instant(env["ins"], offset)
        parsed = fmt.ParsedTimestamp(year=date.year, month=date.month, day=date.day,
                                     weekday_index=date.weekday_index, hour=hour, minute=minute,
                                     second=second, nanos=nanos, has_time=True, offset_seconds=offset)
        env["ts"] = fmt.to_canonical(parsed)
        env["nanos"] = nanos
        env["sigs"] = signer.sign_payload(gst_v2_message({k: v for k, v in env.items() if k != "sigs"}))
    expected = hashlib.sha256(dumps_bytes(env)).digest()
    proof = witness_receipt(expected)
    def check_anchor(raw, assurance):
        result = rt.verify_anchor(rt.bind_anchor(proof), [proof["pubkey_b64"]], gst_instant=env["ins"],
                                  expected_nonce=hashlib.sha256(raw).digest())
        return result["ok"] and (env["ins"], env["nanos"]) <= (result["window"][1], 0)
    result = v2.verify(env, expected_event_hash=base["event_hash"], trust_store=registry,
                       allow_unchecked_replay=True, clock_reading={"state": "VERIFIED"},
                       verify_temporal_anchor=check_anchor)
    # The frozen Python format parser rejects ±24 although calendar.instant_from_parts
    # and the existing JS core accept it. Cross-check arithmetic + crypto separately.
    expected_sealed = result.sealed
    expected_anchored = result.anchored
    if offset:
        expected_sealed = (cal.instant_from_parts(date.day_index, hour, minute, second, offset) == env["ins"]
                           and HybridVerifier.verify(env["pub_classical"], env["pub_pqc"],
                               gst_v2_message({k: v for k, v in env.items() if k != "sigs"}), env["sigs"], env["alg"]))
        expected_anchored = expected_sealed and check_anchor(dumps_bytes(env), None)
    vectors.append({"name": name, "gst": env, "anchorProof": proof, "nonceHex": expected.hex(),
                    "sealed": expected_sealed, "anchored": expected_anchored,
                    "pythonVerifierSealed": result.sealed, "pythonReason": result.crypto.reason})

conversions = []
for unix in [-378691201, -378691200, -1, 0, 63071999, 63072000, 1483228799, 1483228800, 1809129600, 1809129601]:
    offset, extrapolated = tai.tai_minus_utc_checked(unix)
    conversions.append({"unix": str(unix), "tcj": str(tai.instant_from_unix(unix)), "extrapolated": extrapolated})
gap = tai.instant_from_unix(1483228800) - 1
try:
    tai.unix_from_instant(gap)
    raise AssertionError("positive leap gap was relabeled")
except ValueError as error:
    assert "GERO_E3339" in str(error)
metadata.update({"vectors": vectors, "conversions": conversions, "gap": str(gap)})
print(json.dumps(metadata))
