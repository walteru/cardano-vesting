// Lectura de UTxOs vía Koios que SÍ propaga errores.
//
// KoiosProvider.fetchAddressUTxOs de Mesh 1.9.2 atrapa cualquier error y
// devuelve []: en la UI un fallo de red se veía como "No hay fondos".

import type { Asset, UTxO } from "@meshsdk/core";

type KoiosUtxo = {
  tx_hash: string;
  tx_index: number;
  address: string;
  value: string;
  datum_hash: string | null;
  inline_datum: { bytes: string } | null;
  asset_list: { policy_id: string; asset_name: string | null; quantity: string }[] | null;
};

export class ChainReadError extends Error {
  name = "ChainReadError";
}

export function koiosUtxoFetcher(
  baseUrl: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
) {
  return async function fetchAddressUtxos(address: string): Promise<UTxO[]> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}/address_utxos`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ _addresses: [address], _extended: true }),
      });
    } catch (e) {
      throw new ChainReadError(`Sin conexión con Koios (${(e as Error).message})`);
    }
    if (!res.ok) {
      const hint = res.status === 429 ? " (límite de pedidos, probá en un rato)" : "";
      throw new ChainReadError(`Koios respondió ${res.status}${hint}`);
    }
    const data: unknown = await res.json().catch(() => null);
    if (!Array.isArray(data)) throw new ChainReadError("Respuesta inesperada de Koios");
    return (data as KoiosUtxo[]).map(toUtxo);
  };
}

function toUtxo(u: KoiosUtxo): UTxO {
  const amount: Asset[] = [
    { unit: "lovelace", quantity: u.value },
    ...(u.asset_list ?? []).map((a) => ({
      unit: a.policy_id + (a.asset_name ?? ""),
      quantity: a.quantity,
    })),
  ];
  return {
    input: { txHash: u.tx_hash, outputIndex: u.tx_index },
    output: {
      address: u.address,
      amount,
      dataHash: u.datum_hash ?? undefined,
      plutusData: u.inline_datum?.bytes,
    },
  };
}
