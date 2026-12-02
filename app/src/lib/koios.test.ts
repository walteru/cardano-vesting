import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { ChainReadError, koiosUtxoFetcher } from "./koios";
import { fetchLocked, scriptAddress, toMeshDatum, type Chain } from "./vesting";

const URL = "https://preprod.koios.rest/api/v1";
const json = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

const datum = {
  lockUntil: 1_800_000_000_000,
  owner: "00000000000000000000000000000000000000000000000000000001",
  beneficiary: "00000000000000000000000000000000000000000000000000000002",
};

const koiosRow = {
  tx_hash: "ab".repeat(32),
  tx_index: 1,
  address: scriptAddress,
  value: "5000000",
  datum_hash: "cd".repeat(32),
  inline_datum: { bytes: serializeData(toMeshDatum(datum)) },
  asset_list: [{ policy_id: "ef".repeat(28), asset_name: "4142", quantity: "7" }],
};

describe("koiosUtxoFetcher", () => {
  it("mapea la respuesta a UTxO de Mesh", async () => {
    const [u] = await koiosUtxoFetcher(URL, json([koiosRow]))(scriptAddress);
    expect(u.input).toEqual({ txHash: koiosRow.tx_hash, outputIndex: 1 });
    expect(u.output.amount).toEqual([
      { unit: "lovelace", quantity: "5000000" },
      { unit: "ef".repeat(28) + "4142", quantity: "7" },
    ]);
    expect(u.output.plutusData).toBe(koiosRow.inline_datum.bytes);
  });

  it("dirección sin UTxOs: lista vacía, sin error", async () => {
    await expect(koiosUtxoFetcher(URL, json([]))(scriptAddress)).resolves.toEqual([]);
  });

  it("error HTTP: lanza ChainReadError", async () => {
    const f = koiosUtxoFetcher(URL, json({ message: "rate limited" }, 429));
    await expect(f(scriptAddress)).rejects.toThrow(ChainReadError);
    await expect(f(scriptAddress)).rejects.toThrow(/429/);
  });

  it("sin red: lanza ChainReadError", async () => {
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(koiosUtxoFetcher(URL, offline)(scriptAddress)).rejects.toThrow(/Sin conexión/);
  });

  it("respuesta que no es lista: lanza ChainReadError", async () => {
    await expect(koiosUtxoFetcher(URL, json({ oops: 1 }))(scriptAddress)).rejects.toThrow(
      /inesperada/,
    );
  });
});

describe("fetchLocked con el fetcher estricto", () => {
  const chainWith = (f: typeof fetch): Chain => ({
    fetcher: {} as Chain["fetcher"],
    fetchAddressUtxos: koiosUtxoFetcher(URL, f),
  });

  it("decodifica el datum de la UTxO del contrato", async () => {
    const [l] = await fetchLocked(chainWith(json([koiosRow])));
    expect(l.datum).toEqual(datum);
    expect(l.lovelace).toBe(5_000_000n);
  });

  it("propaga el error en lugar de devolver 'sin fondos'", async () => {
    await expect(fetchLocked(chainWith(json({}, 503)))).rejects.toThrow(ChainReadError);
  });
});
