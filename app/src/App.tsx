import { BrowserWallet, KoiosProvider, type Wallet } from "@meshsdk/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  NETWORK,
  buildLockTx,
  buildUnlockTx,
  fetchLocked,
  pubKeyHashOf,
  roleOf,
  scriptAddress,
  type Chain,
  type LockedUtxo,
} from "./lib/vesting";
import { koiosUtxoFetcher } from "./lib/koios";
import "./App.css";

// Koios público (sin API key) a través del proxy de Vite: ver vite.config.ts.
// VITE_KOIOS_URL permite apuntar a otro endpoint al desplegar.
const KOIOS_URL: string =
  import.meta.env.VITE_KOIOS_URL ?? `${window.location.origin}/koios`;
const koios = new KoiosProvider(KOIOS_URL);
const chain: Chain = {
  fetcher: koios,
  submitter: koios,
  fetchAddressUtxos: koiosUtxoFetcher(KOIOS_URL),
};

const explorer = (tx: string) => `https://${NETWORK}.cardanoscan.io/transaction/${tx}`;
const short = (s: string, n = 8) => (s.length > 2 * n ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
const toAda = (lovelace: bigint) => (Number(lovelace) / 1e6).toLocaleString("es-AR");
const fmtDate = (ms: number) => new Date(ms).toLocaleString("es-AR");

/** Valor por defecto del input datetime-local: dentro de 10 minutos. */
const defaultDeadline = () => {
  const d = new Date(Date.now() + 10 * 60_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

type Log = { kind: "ok" | "err" | "info"; text: string; tx?: string };

export default function App() {
  const [installed, setInstalled] = useState<Wallet[]>([]);
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [address, setAddress] = useState("");
  const [locked, setLocked] = useState<LockedUtxo[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<Log[]>([]);
  const [now, setNow] = useState(Date.now());

  const [amount, setAmount] = useState("5");
  const [beneficiary, setBeneficiary] = useState("");
  const [deadline, setDeadline] = useState(defaultDeadline);

  const pkh = useMemo(() => (address ? pubKeyHashOf(address) : ""), [address]);
  const push = (l: Log) => setLog((prev) => [l, ...prev].slice(0, 20));

  useEffect(() => {
    setInstalled(BrowserWallet.getInstalledWallets());
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    setLoadState("loading");
    try {
      setLocked(await fetchLocked(chain));
      setLoadState("ok");
    } catch (e) {
      // No se vacía `locked`: si había datos, se siguen mostrando como último estado conocido.
      setLoadError((e as Error).message);
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function connect(name: string) {
    try {
      const w = await BrowserWallet.enable(name);
      if ((await w.getNetworkId()) !== 0) {
        push({ kind: "err", text: "La wallet está en mainnet: cambiala a Preprod." });
        return;
      }
      const addr = await w.getChangeAddress();
      setWallet(w);
      setAddress(addr);
      setBeneficiary((b) => b || addr);
      push({ kind: "info", text: `Conectado a ${name}` });
    } catch (e) {
      push({ kind: "err", text: `No se pudo conectar: ${(e as Error).message}` });
    }
  }

  /** Firma (parcial: el script no firma) y envía. */
  async function signAndSubmit(unsigned: string) {
    if (!wallet) throw new Error("Sin wallet");
    const signed = await wallet.signTx(unsigned, true);
    return wallet.submitTx(signed);
  }

  async function run(label: string, fn: () => Promise<string>) {
    setBusy(true);
    try {
      const tx = await fn();
      push({ kind: "ok", text: `${label}: enviada`, tx });
      setTimeout(refresh, 25_000); // un bloque ~20 s
    } catch (e) {
      const msg = e instanceof Error ? e.message : JSON.stringify(e);
      push({ kind: "err", text: `${label}: ${msg}` });
    } finally {
      setBusy(false);
    }
  }

  const onLock = () =>
    run("Bloqueo", async () => {
      const lovelace = BigInt(Math.round(Number(amount) * 1e6));
      const unsigned = await buildLockTx(chain, wallet!, {
        lovelace,
        lockUntil: new Date(deadline).getTime(),
        beneficiaryAddress: beneficiary.trim(),
      });
      return signAndSubmit(unsigned);
    });

  const onUnlock = (l: LockedUtxo) =>
    run("Retiro", async () => signAndSubmit(await buildUnlockTx(chain, wallet!, l)));

  return (
    <main>
      <header>
        <h1>Vesting en Cardano</h1>
        <p className="sub">
          Contrato Aiken (Plutus V3) · {NETWORK} · el dueño retira cuando quiere, el beneficiario
          después de la fecha límite.
        </p>
        <p className="mono small">
          Contrato:{" "}
          <a
            href={`https://${NETWORK}.cardanoscan.io/address/${scriptAddress}`}
            target="_blank"
            rel="noreferrer"
          >
            {short(scriptAddress, 14)}
          </a>
        </p>
      </header>

      <section className="card">
        <h2>1 · Wallet</h2>
        {wallet ? (
          <p className="mono small">
            {short(address, 14)}
            <br />
            pkh: {short(pkh, 10)}
          </p>
        ) : installed.length ? (
          <div className="row">
            {installed.map((w) => (
              <button key={w.id} onClick={() => connect(w.id)}>
                <img src={w.icon} alt="" width={18} height={18} /> {w.name}
              </button>
            ))}
          </div>
        ) : (
          <p>
            No hay wallets CIP-30. Instalá <a href="https://www.lace.io/">Lace</a> o{" "}
            <a href="https://eternl.io/">Eternl</a>, pasala a <b>Preprod</b> y cargá tADA del{" "}
            <a href="https://docs.cardano.org/cardano-testnets/tools/faucet">faucet</a>.
          </p>
        )}
      </section>

      <section className="card">
        <h2>2 · Bloquear tADA</h2>
        <label>
          Monto (tADA)
          <input type="number" min="2" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          Dirección del beneficiario
          <input
            className="mono"
            placeholder="addr_test1…"
            value={beneficiary}
            onChange={(e) => setBeneficiary(e.target.value)}
          />
        </label>
        <label>
          Liberado a partir de
          <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <button className="primary" disabled={!wallet || busy} onClick={onLock}>
          Bloquear
        </button>
      </section>

      <section className="card">
        <div className="row between">
          <h2>3 · Fondos en el contrato</h2>
          <button onClick={refresh} disabled={busy || loadState === "loading"}>
            {loadState === "loading" ? "Consultando…" : "Actualizar"}
          </button>
        </div>
        {loadState === "error" && (
          <div className="alert" role="alert">
            <span>
              No se pudo leer el contrato: {loadError}
              {locked.length > 0 && " · mostrando el último estado conocido"}
            </span>
            <button onClick={refresh}>Reintentar</button>
          </div>
        )}
        {loadState === "loading" && locked.length === 0 && <p className="small">Consultando la red…</p>}
        {loadState === "ok" && locked.length === 0 && <p className="small">No hay fondos bloqueados.</p>}
        <ul className="list">
          {locked.map((l) => {
            const role = pkh ? roleOf(l.datum, pkh) : "none";
            const vencido = now > l.datum.lockUntil + 60_000;
            const canUnlock = role === "owner" || (role === "beneficiary" && vencido);
            return (
              <li key={`${l.utxo.input.txHash}#${l.utxo.input.outputIndex}`}>
                <div>
                  <b>{toAda(l.lovelace)} tADA</b>{" "}
                  {role !== "none" && <span className={`tag ${role}`}>{role === "owner" ? "dueño" : "beneficiario"}</span>}
                  <div className="small">
                    {vencido ? "Liberado" : "Bloqueado hasta"} {fmtDate(l.datum.lockUntil)}
                  </div>
                  <div className="mono small">
                    <a href={explorer(l.utxo.input.txHash)} target="_blank" rel="noreferrer">
                      {short(l.utxo.input.txHash)}#{l.utxo.input.outputIndex}
                    </a>
                  </div>
                </div>
                <button disabled={!wallet || busy || !canUnlock} onClick={() => onUnlock(l)}>
                  Retirar
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {log.length > 0 && (
        <section className="card">
          <h2>Actividad</h2>
          <ul className="log">
            {log.map((l, i) => (
              <li key={i} className={l.kind}>
                {l.text}{" "}
                {l.tx && (
                  <a className="mono" href={explorer(l.tx)} target="_blank" rel="noreferrer">
                    {short(l.tx)}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
