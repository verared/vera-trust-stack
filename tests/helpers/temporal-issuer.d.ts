import { type Hash, type TcjTable } from '@verared/gerarion-time';
import { type TemporalSidecar, type TrustedRoots, type AdapterTemporalPolicy } from '../../packages/trust-layer/src/temporal/index';
export declare function jcs(value: unknown): string;
export declare function hex(bytes: Uint8Array): string;
export declare function unhex(value: string): Uint8Array;
export declare function b64(bytes: Uint8Array): string;
export declare const utf8: (s: string) => Uint8Array;
export declare function sha256Hash(bytes: Uint8Array): Promise<Hash>;
export declare function isoOf(unixSeconds: bigint): string;
export interface TestIssuer {
    issuer: string;
    kid: string;
    edPrivate: CryptoKey;
    edPubHex: string;
    mlSecret: Uint8Array;
    mlPubHex: string;
}
export declare function makeIssuer(issuer?: string, kid?: string): Promise<TestIssuer>;
export declare function issueGstReceipt(keys: TestIssuer, eventHash: string, unixSeconds: bigint): Promise<Uint8Array>;
export interface TestWitness {
    id: string;
    privateKey: CryptoKey;
    publicKey: Uint8Array;
}
export declare function makeWitness(id?: string): Promise<TestWitness>;
/** Recibo de testigo gusroughtime-001 sobre el nonce (bytes crudos 32). */
export declare function makeAnchorProof(witness: TestWitness, nonce: Uint8Array, midpointIso: string, radiusS: number): Promise<Uint8Array>;
export declare const REFERENCE_TABLE_DIGEST = "sha256:a6187258a85863e259a45f363d98ac5071f007ba4c0b61a1f331bb0b0f562f5b";
export declare const referenceTable: TcjTable;
export declare const TEST_EVAL_UNIX = 1779520193n;
export declare const TEST_SITE_DID = "did:apw:temporal.test";
export interface TemporalFixture {
    issuer: TestIssuer;
    witness: TestWitness;
    artifactBytes: Uint8Array;
    receipt: Uint8Array;
    nonce: Uint8Array;
    anchorProof: Uint8Array | null;
    sidecar: TemporalSidecar;
    roots: TrustedRoots;
    table: TcjTable;
    policy: AdapterTemporalPolicy & {
        bindingProfile: string;
        witnessProfile: string;
    };
    evaluationTimeUtc: {
        unixSeconds: bigint;
        nanos: number;
    };
}
/**
 * Construye un bundle temporal completo y determinista para un artefacto:
 * recibo GST v2 firmado (Ed25519+ML-DSA-65) sobre sha256(artifactBytes) y,
 * salvo que se pida lo contrario, ancla de testigo válida.
 */
export declare function makeTemporalFixture(artifactBytes: Uint8Array, opts?: {
    require?: 'sealed' | 'anchored';
    withAnchor?: boolean;
    evalUnix?: bigint;
}): Promise<TemporalFixture>;
/** Serializa el fixture al formato wire del bundle JSON del CLI. */
export declare function toCliBundle(fx: TemporalFixture): Record<string, unknown>;
