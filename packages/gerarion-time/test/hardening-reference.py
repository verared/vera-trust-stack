# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 verared contributors
"""Read-only Python oracle. Resign mutations so schema checks cannot hide behind bad signatures."""
import copy
import hashlib
import json
import sys

from gerarion.core import format as fmt
from gerarion.gst import v2
from gerarion.gst.adapters import HybridSigner
from gerarion.gst.envelope import gst_v2_message
from gerarion.gst.jcs import dumps_bytes

if sys.argv[1:] == ["jcs"]:
    out = []
    for text in json.load(sys.stdin):
        try:
            out.append({"ok": True, "hex": dumps_bytes(json.loads(text)).hex()})
        except Exception:
            out.append({"ok": False})
    print(json.dumps(out))
    raise SystemExit

signer = HybridSigner(seed_classical=b"E" * 32, seed_pqc=b"S" * 32)
registry = v2.KeyRegistry()
registry.register_signer(issuer="p2a-parity", kid="k1", signer=signer)
event_hash = "sha256:" + "ab" * 32
base = v2.create(fmt.parse("2031DY-03-08-T-09:30:00-SC-TCJ+0"), signer,
                 event_hash=event_hash, issuer="p2a-parity", kid="k1", seq=1)
mutations = [("valid", None, None), ("signed_extension", "note", {
    "text": 'Unicode 😀 / quote " and slash \\ and newline\n',
    "__proto__": {"safe": True}, "array": [None, True, 0.1]
})]
for field in ["alg", "alg_classical", "alg_pqc", "kid_classical", "kid_pqc", "pub_classical", "pub_pqc", "kid", "issuer", "policy_version", "nonce", "seq", "ts", "ins", "nanos", "scale", "gst_version"]:
    mutations.append(("missing_" + field, field, None))
mutations += [
    ("nonce_short", "nonce", "ab" * 15), ("nonce_upper", "nonce", "AB" * 16),
    ("seq_negative", "seq", -1), ("seq_bool", "seq", True), ("seq_float", "seq", 0.5),
    ("ins_string", "ins", str(base["ins"])), ("ins_offset", "ins", base["ins"] + 1),
    ("nanos_negative", "nanos", -1), ("nanos_overflow", "nanos", 10**9),
    ("nanos_bool", "nanos", True), ("scale_tai", "scale", "TAI"),
    ("bad_version", "gst_version", "1.0"), ("bad_ts", "ts", "2031DY-03-08-T-25:30:00-SC-TCJ+0"),
    ("offset_overflow", "ts", "2031DY-03-08-T-09:30:00-SC-TCJ+24:01"),
    ("bad_event", "event_hash", "sha256:" + "cd" * 32),
    ("sigs_alg", "sigs.alg", "HYBRID-ED25519-ML-DSA-44"),
    ("ed_hex", "sigs.ed25519", "!!" * 64), ("ml_base64", "sigs.mldsa", "not/base64=="),
]
out = []
for name, field, value in mutations:
    env = copy.deepcopy(base)
    if field and not field.startswith("sigs."):
        if value is None:
            env.pop(field)
        else:
            env[field] = value
        try:
            env["sigs"] = signer.sign_payload(gst_v2_message({k: v for k, v in env.items() if k != "sigs"}))
        except Exception:
            pass
    elif field == "sigs.alg":
        env["sigs"]["alg"] = value
    elif field:
        env["sigs"]["sigs"][field.split(".")[1]] = value
    try:
        result = v2.verify(env, expected_event_hash=event_hash, trust_store=registry, allow_unchecked_replay=True)
        accepted = result.sealed
    except Exception:
        accepted = False
    out.append({"name": name, "envelope": env, "accepted": accepted})
strict_cases = []
for field, value in [("alg_classical", "OTHER"), ("alg_pqc", "ML-DSA-44"),
                     ("nonce", base["nonce"] + "\n"), ("alg_future", "unregistered")]:
    env = copy.deepcopy(base)
    env[field] = value
    env["sigs"] = signer.sign_payload(gst_v2_message({k: v for k, v in env.items() if k != "sigs"}))
    accepted = v2.verify(env, expected_event_hash=event_hash, trust_store=registry,
                         allow_unchecked_replay=True).sealed
    strict_cases.append({"name": field, "envelope": env, "pythonAccepted": accepted})
print(json.dumps({"eventHash": event_hash, "trustedIssuers": {
    "p2a-parity": {"ed25519": signer.public_key_hex, "mldsa": signer.public_key_pqc_hex}
}, "cases": out, "strictCases": strict_cases,
    "bindingNonceHex": hashlib.sha256(dumps_bytes(base)).hexdigest()}))
