# cardano-vesting

dApp de **vesting** en Cardano: bloqueás tADA en un smart contract a nombre de un
beneficiario, que puede retirarlos recién después de una fecha límite. El dueño
puede recuperarlos en cualquier momento.

- **On-chain:** [Aiken](https://aiken-lang.org) v1.1.24, Plutus V3, stdlib v4.
- **Off-chain:** TypeScript + [Mesh SDK](https://meshjs.dev) 1.9 (`MeshTxBuilder`).
- **Frontend:** React 19 + Vite, wallet CIP-30 (Lace, Eternl…).
- **Chain data:** [Koios](https://koios.rest) público, sin API key, vía proxy de Vite (`/koios`) para no depender de CORS.
- **Red:** Preprod (testnet).

Diagrama de arquitectura: [`docs/arquitectura.html`](docs/arquitectura.html).
Viniendo de Ethereum: [`docs/ethereum-vs-cardano.md`](docs/ethereum-vs-cardano.md).

## El contrato

```aiken
spend(datum: Option<VestingDatum>, _redeemer, _own_ref, self: Transaction) {
  expect Some(d) = datum
  or {
    key_signed(self, d.owner),
    and {
      key_signed(self, d.beneficiary),
      interval.is_entirely_after(self.validity_range, d.lock_until),
    },
  }
}
```

En Cardano no hay `now`: el tiempo se prueba con el **rango de validez** de la
transacción. El beneficiario arma una tx cuyo límite inferior es posterior a
`lock_until`; el nodo rechaza la tx si ese límite está en el futuro, así que
nadie puede "adelantar el reloj".

## Estructura

```
onchain/   validators/vesting.ak   contrato + tests (unitarios y property-based)
           plutus.json             blueprint compilado (CIP-57)
docs/      arquitectura.html       diagrama de las partes
           ethereum-vs-cardano.md  comparación con una dApp Solidity
app/       src/lib/vesting.ts      off-chain: dirección, datum, lock / unlock
           src/lib/vesting.test.ts e2e offline: arma txs reales y evalúa el script
           src/App.tsx             UI
```

## Correrlo

Requiere Node 22 (`nvm use` toma la versión de `.nvmrc`).

```bash
cd onchain && npm i && npm run check     # 8 tests del contrato
cd ../app  && npm i
npm run sync-contract                    # aiken build + copia plutus.json
npm test                                 # 8 tests off-chain
npm run dev
```

Para usar la UI: instalá Lace o Eternl, cambiala a **Preprod**, cargá tADA del
[faucet](https://docs.cardano.org/cardano-testnets/tools/faucet) y configurá
colateral (5 ADA) en la wallet.

## Tests

| Capa | Qué se prueba |
|---|---|
| Aiken | dueño antes del plazo ✔ · beneficiario después ✔ · beneficiario antes ✘ · justo en el plazo ✘ · sin rango de validez ✘ · tercero ✘ · sin datum ✘ · property: cualquier rango posterior ✔ (100 casos) |
| TypeScript | datum CBOR ida y vuelta · tx de lock · unlock dueño / beneficiario (el script se **evalúa** localmente) · guardas off-chain · el script rechaza al beneficiario sin rango y a un tercero aunque se salteen las guardas |

## Licencia

[MIT](LICENSE).

## Developer Experience

Ver [FRICCION.md](FRICCION.md): lo que fue fácil y lo que costó.
