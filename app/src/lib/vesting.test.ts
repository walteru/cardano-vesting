// Test end-to-end offline: construye transacciones reales con UTxOs simuladas.
// MeshTxBuilder evalúa el script compilado (plutus.json) localmente, así que
// si el contrato rechaza la tx, `complete()` falla.

import { MeshWallet, OfflineFetcher, mConStr0, serializeData, type IFetcher, type UTxO } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildLockTx,
  buildUnlockTx,
  fetchLocked,
  parseDatum,
  pickCollateral,
  pubKeyHashOf,
  script,
  scriptAddress,
  toMeshDatum,
  type Chain,
  type LockedUtxo,
  type VestingDatum,
  type WalletLike,
} from "./vesting";
import { MeshTxBuilder } from "@meshsdk/core";

const hex = (n: number) => n.toString(16).padStart(64, "0");
const ada = (n: number) => [{ unit: "lovelace", quantity: String(n * 1_000_000) }];

async function makeWallet(seed: number) {
  const w = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await w.init();
  const address = await w.getChangeAddress();
  const utxo: UTxO = {
    input: { txHash: hex(seed), outputIndex: 0 },
    output: { address, amount: ada(100) },
  };
  const coll: UTxO = {
    input: { txHash: hex(seed), outputIndex: 1 },
    output: { address, amount: ada(5) },
  };
  const wallet: WalletLike = {
    getChangeAddress: async () => address,
    getUtxos: async () => [utxo],
    getCollateral: async () => [coll],
  };
  return { address, pkh: pubKeyHashOf(address), wallet, utxos: [utxo, coll] };
}

const NOW = Date.now();
const PAST = NOW - 60 * 60 * 1000; // plazo cumplido hace 1 h
const FUTURE = NOW + 60 * 60 * 1000; // plazo dentro de 1 h

let owner: Awaited<ReturnType<typeof makeWallet>>;
let beneficiary: Awaited<ReturnType<typeof makeWallet>>;
let stranger: Awaited<ReturnType<typeof makeWallet>>;

function chainWith(lockedDatums: VestingDatum[]): Chain {
  // Fricción Mesh 1.9.2: OfflineFetcher no es asignable a IFetcher por tipos
  // (propiedad `network` privada), aunque en runtime funciona.
  const offline = new OfflineFetcher("preprod");
  const fetcher = offline as unknown as IFetcher;
  offline.addUTxOs([...owner.utxos, ...beneficiary.utxos, ...stranger.utxos]);
  if (lockedDatums.length === 0) return { fetcher };
  offline.addUTxOs(
    lockedDatums.map((d, i) => ({
      input: { txHash: hex(1000 + i), outputIndex: 0 },
      output: {
        address: scriptAddress,
        amount: ada(10),
        plutusData: serializeData(toMeshDatum(d)),
      },
    })),
  );
  return { fetcher };
}

beforeAll(async () => {
  owner = await makeWallet(1);
  beneficiary = await makeWallet(2);
  stranger = await makeWallet(3);
});

describe("pickCollateral", () => {
  const u = (i: number, amount: { unit: string; quantity: string }[]): UTxO => ({
    input: { txHash: hex(500 + i), outputIndex: 0 },
    output: { address: "addr_test", amount },
  });
  it("elige la UTxO solo-ADA más chica que alcance 5 ADA", () => {
    const utxos = [
      u(1, ada(100)),
      u(2, ada(3)),
      u(3, [...ada(5), { unit: "ab".repeat(28), quantity: "1" }]),
      u(4, ada(6)),
    ];
    expect(pickCollateral(utxos)?.input.txHash).toBe(hex(504));
  });
  it("sin UTxO apta devuelve undefined", () => {
    expect(pickCollateral([u(1, ada(2))])).toBeUndefined();
  });
});

describe("datum", () => {
  it("ida y vuelta CBOR", () => {
    const d = { lockUntil: FUTURE, owner: owner.pkh, beneficiary: beneficiary.pkh };
    expect(parseDatum(serializeData(toMeshDatum(d)))).toEqual(d);
  });
});

describe("lock", () => {
  it("arma la tx que envía ADA al contrato con inline datum", async () => {
    const tx = await buildLockTx(chainWith([]), owner.wallet, {
      lovelace: 10_000_000n,
      lockUntil: FUTURE,
      beneficiaryAddress: beneficiary.address,
    });
    expect(tx).toMatch(/^[0-9a-f]+$/);
  });
});

describe("unlock", () => {
  const locked = async (d: VestingDatum): Promise<LockedUtxo> =>
    (await fetchLocked(chainWith([d])))[0];

  it("dueño retira antes del plazo", async () => {
    const l = await locked({ lockUntil: FUTURE, owner: owner.pkh, beneficiary: beneficiary.pkh });
    await expect(buildUnlockTx(chainWith([l.datum]), owner.wallet, l, NOW)).resolves.toMatch(
      /^[0-9a-f]+$/,
    );
  });

  it("beneficiario retira después del plazo", async () => {
    const d = { lockUntil: PAST, owner: owner.pkh, beneficiary: beneficiary.pkh };
    const l = await locked(d);
    await expect(buildUnlockTx(chainWith([d]), beneficiary.wallet, l, NOW)).resolves.toMatch(
      /^[0-9a-f]+$/,
    );
  });

  it("beneficiario no puede antes del plazo (guarda off-chain)", async () => {
    const d = { lockUntil: FUTURE, owner: owner.pkh, beneficiary: beneficiary.pkh };
    const l = await locked(d);
    await expect(buildUnlockTx(chainWith([d]), beneficiary.wallet, l, NOW)).rejects.toThrow(
      /plazo/,
    );
  });

  it("sin colateral informado por la wallet usa una UTxO apta propia", async () => {
    const l = await locked({ lockUntil: FUTURE, owner: owner.pkh, beneficiary: beneficiary.pkh });
    const noColl: WalletLike = { ...owner.wallet, getCollateral: async () => [] };
    await expect(buildUnlockTx(chainWith([l.datum]), noColl, l, NOW)).resolves.toMatch(/^[0-9a-f]+$/);
  });

  it("tercero no puede (guarda off-chain)", async () => {
    const d = { lockUntil: PAST, owner: owner.pkh, beneficiary: beneficiary.pkh };
    const l = await locked(d);
    await expect(buildUnlockTx(chainWith([d]), stranger.wallet, l, NOW)).rejects.toThrow(
      /ni beneficiaria/,
    );
  });

  it("el contrato on-chain rechaza al beneficiario sin rango de validez", async () => {
    // Saltea la guarda off-chain: arma la tx a mano, como lo haría un atacante.
    const d = { lockUntil: PAST, owner: owner.pkh, beneficiary: beneficiary.pkh };
    const l = await locked(d);
    const [coll] = await beneficiary.wallet.getCollateral();
    const build = new MeshTxBuilder({ fetcher: chainWith([d]).fetcher, network: "preprod" })
      .spendingPlutusScriptV3()
      .txIn(l.utxo.input.txHash, l.utxo.input.outputIndex, l.utxo.output.amount, scriptAddress)
      .txInInlineDatumPresent()
      .txInRedeemerValue(mConStr0([]))
      .txInScript(script.code)
      .requiredSignerHash(beneficiary.pkh)
      .txInCollateral(coll.input.txHash, coll.input.outputIndex, coll.output.amount, coll.output.address)
      .changeAddress(beneficiary.address)
      .selectUtxosFrom(await beneficiary.wallet.getUtxos())
      .complete();
    const err = await build.then(() => null, (e: unknown) => String((e as Error)?.message ?? JSON.stringify(e)));
    expect(err).toMatch(/script evaluation failed/);
  });

  it("el contrato on-chain rechaza a un tercero que firma", async () => {
    const d = { lockUntil: PAST, owner: owner.pkh, beneficiary: beneficiary.pkh };
    const l = await locked(d);
    const [coll] = await stranger.wallet.getCollateral();
    const build = new MeshTxBuilder({ fetcher: chainWith([d]).fetcher, network: "preprod" })
      .spendingPlutusScriptV3()
      .txIn(l.utxo.input.txHash, l.utxo.input.outputIndex, l.utxo.output.amount, scriptAddress)
      .txInInlineDatumPresent()
      .txInRedeemerValue(mConStr0([]))
      .txInScript(script.code)
      .requiredSignerHash(stranger.pkh)
      .txInCollateral(coll.input.txHash, coll.input.outputIndex, coll.output.amount, coll.output.address)
      .changeAddress(stranger.address)
      .selectUtxosFrom(await stranger.wallet.getUtxos())
      .complete();
    const err = await build.then(() => null, (e: unknown) => String((e as Error)?.message ?? JSON.stringify(e)));
    expect(err).toMatch(/script evaluation failed/);
  });
});
