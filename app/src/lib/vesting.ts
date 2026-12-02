// Off-chain del contrato de vesting (validators/vesting.ak).
// Lógica pura: no depende de React ni del navegador, así se puede probar en Node.

import {
  MeshTxBuilder,
  SLOT_CONFIG_NETWORK,
  applyCborEncoding,
  deserializeAddress,
  deserializeDatum,
  mConStr0,
  serializePlutusScript,
  slotToBeginUnixTime,
  unixTimeToEnclosingSlot,
  type IEvaluator,
  type IFetcher,
  type ISubmitter,
  type PlutusScript,
  type UTxO,
} from "@meshsdk/core";
import blueprint from "../plutus.json";

export const NETWORK = "preprod" as const;
const NETWORK_ID = 0; // 0 = testnets, 1 = mainnet
const SLOT_CONFIG = SLOT_CONFIG_NETWORK[NETWORK];

// ------------------------------------------------------------ Script ------

const validator = blueprint.validators.find(
  (v) => v.title === "vesting.vesting.spend",
);
if (!validator) throw new Error("vesting.vesting.spend no está en plutus.json");

export const script: PlutusScript = {
  code: applyCborEncoding(validator.compiledCode),
  version: "V3",
};
export const scriptHash: string = validator.hash;
export const scriptAddress: string = serializePlutusScript(
  script,
  undefined,
  NETWORK_ID,
).address;

// ------------------------------------------------------------- Datum ------

export type VestingDatum = {
  lockUntil: number; // POSIX ms
  owner: string; // verification key hash (hex)
  beneficiary: string; // verification key hash (hex)
};

/** Datum en formato "Mesh" (mismo orden de campos que el tipo Aiken). */
export const toMeshDatum = (d: VestingDatum) =>
  mConStr0([d.lockUntil, d.owner, d.beneficiary]);

type RawConstr = {
  constructor: number | bigint;
  fields: ({ int: number | bigint } | { bytes: string })[];
};

/** Decodifica el inline datum (CBOR hex) de una UTxO del contrato. */
export function parseDatum(cbor: string | undefined): VestingDatum | null {
  if (!cbor) return null;
  try {
    const d = deserializeDatum<RawConstr>(cbor);
    const [t, o, b] = d.fields;
    if (Number(d.constructor) !== 0 || !("int" in t) || !("bytes" in o) || !("bytes" in b))
      return null;
    return { lockUntil: Number(t.int), owner: o.bytes, beneficiary: b.bytes };
  } catch {
    return null;
  }
}

/** Hash de la clave de pago de una dirección (lo que el contrato compara). */
export const pubKeyHashOf = (bech32: string): string => {
  const { pubKeyHash } = deserializeAddress(bech32);
  if (!pubKeyHash) throw new Error("La dirección no tiene clave de pago (¿es de script?)");
  return pubKeyHash;
};

// ------------------------------------------------------------ Wallet ------

/** Subconjunto de CIP-30 que necesitamos: lo cumplen BrowserWallet y MeshWallet. */
export interface WalletLike {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<UTxO[]>;
  getCollateral(): Promise<UTxO[]>;
}

export type Chain = {
  fetcher: IFetcher;
  submitter?: ISubmitter;
  /** Si se omite, Mesh evalúa los scripts localmente. */
  evaluator?: IEvaluator;
  /**
   * Lectura de UTxOs de una dirección que lanza error si falla. Si se omite se
   * usa `fetcher.fetchAddressUTxOs`, que en KoiosProvider devuelve [] ante errores.
   */
  fetchAddressUtxos?: (address: string) => Promise<UTxO[]>;
};

const newBuilder = (chain: Chain) =>
  new MeshTxBuilder({
    fetcher: chain.fetcher,
    submitter: chain.submitter,
    evaluator: chain.evaluator,
    network: NETWORK,
  });

// -------------------------------------------------------- Locked UTxOs ----

export type LockedUtxo = { utxo: UTxO; datum: VestingDatum; lovelace: bigint };

export async function fetchLocked(chain: Chain): Promise<LockedUtxo[]> {
  const utxos = chain.fetchAddressUtxos
    ? await chain.fetchAddressUtxos(scriptAddress)
    : await chain.fetcher.fetchAddressUTxOs(scriptAddress);
  return utxos.flatMap((utxo) => {
    const datum = parseDatum(utxo.output.plutusData);
    if (!datum) return []; // UTxOs ajenas o mal formadas: se ignoran
    const lovelace = BigInt(
      utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    return [{ utxo, datum, lovelace }];
  });
}

// --------------------------------------------------------------- Lock -----

export async function buildLockTx(
  chain: Chain,
  wallet: WalletLike,
  p: { lovelace: bigint; lockUntil: number; beneficiaryAddress: string },
): Promise<string> {
  if (p.lovelace < 2_000_000n) throw new Error("Mínimo 2 ADA");
  const changeAddress = await wallet.getChangeAddress();
  const datum: VestingDatum = {
    lockUntil: p.lockUntil,
    owner: pubKeyHashOf(changeAddress),
    beneficiary: pubKeyHashOf(p.beneficiaryAddress),
  };
  return newBuilder(chain)
    .txOut(scriptAddress, [{ unit: "lovelace", quantity: p.lovelace.toString() }])
    .txOutInlineDatumValue(toMeshDatum(datum))
    .changeAddress(changeAddress)
    .selectUtxosFrom(await wallet.getUtxos())
    .complete();
}

// ------------------------------------------------------------- Unlock -----

export type Role = "owner" | "beneficiary" | "none";

export const roleOf = (d: VestingDatum, pkh: string): Role =>
  pkh === d.owner ? "owner" : pkh === d.beneficiary ? "beneficiary" : "none";

/**
 * Rango de validez para el beneficiario: el límite inferior debe ser
 * estrictamente posterior a `lockUntil` (ver `is_entirely_after`).
 * Se resta un margen para no construir una tx "del futuro".
 */
export function beneficiaryValidity(lockUntil: number, now = Date.now()) {
  const from = unixTimeToEnclosingSlot(now - 60_000, SLOT_CONFIG);
  const fromTime = slotToBeginUnixTime(from, SLOT_CONFIG);
  if (fromTime <= lockUntil) {
    const falta = Math.ceil((lockUntil - fromTime) / 1000);
    throw new Error(`Todavía no se cumplió el plazo (faltan ~${falta}s + 1 min de margen)`);
  }
  return { invalidBefore: from, invalidHereafter: from + 15 * 60 };
}

export async function buildUnlockTx(
  chain: Chain,
  wallet: WalletLike,
  locked: LockedUtxo,
  now = Date.now(),
): Promise<string> {
  const changeAddress = await wallet.getChangeAddress();
  const pkh = pubKeyHashOf(changeAddress);
  const role = roleOf(locked.datum, pkh);
  if (role === "none") throw new Error("Esta wallet no es dueña ni beneficiaria");

  const walletUtxos = await wallet.getUtxos();
  const collateral = await resolveCollateral(wallet, walletUtxos);
  const sameRef = (u: UTxO) =>
    u.input.txHash === collateral.input.txHash &&
    u.input.outputIndex === collateral.input.outputIndex;
  // No usar la UTxO de colateral también como input, si hay otras.
  const spendable = walletUtxos.filter((u) => !sameRef(u));

  const { input, output } = locked.utxo;
  let tx = newBuilder(chain)
    .spendingPlutusScriptV3()
    .txIn(input.txHash, input.outputIndex, output.amount, output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(mConStr0([]))
    .txInScript(script.code)
    .requiredSignerHash(pkh)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    );

  if (role === "beneficiary") {
    const v = beneficiaryValidity(locked.datum.lockUntil, now);
    tx = tx.invalidBefore(v.invalidBefore).invalidHereafter(v.invalidHereafter);
  }

  return tx
    .changeAddress(changeAddress)
    .selectUtxosFrom(spendable.length ? spendable : walletUtxos)
    .complete();
}

// ---------------------------------------------------------- Colateral -----

const MIN_COLLATERAL = 5_000_000n;

const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/**
 * UTxO apta como colateral: solo ADA (sin tokens) y al menos 5 ADA.
 * Elige la más chica para no inmovilizar fondos de más.
 */
export function pickCollateral(utxos: UTxO[]): UTxO | undefined {
  return utxos
    .filter((u) => u.output.amount.every((a) => a.unit === "lovelace"))
    .filter((u) => lovelaceOf(u) >= MIN_COLLATERAL)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : lovelaceOf(a) > lovelaceOf(b) ? 1 : 0))[0];
}

/**
 * Colateral informado por la wallet (CIP-30) o, si no informa ninguno, una
 * UTxO apta de la propia wallet. Algunas wallets (Lace, tras cambiar de
 * cuenta) devuelven [] aunque el colateral exista.
 */
async function resolveCollateral(wallet: WalletLike, utxos: UTxO[]): Promise<UTxO> {
  const fromWallet = await wallet.getCollateral().catch(() => [] as UTxO[]);
  const c = fromWallet[0] ?? pickCollateral(utxos);
  if (!c) throw new Error("No hay colateral: hace falta una UTxO de al menos 5 tADA sin tokens");
  return c;
}
