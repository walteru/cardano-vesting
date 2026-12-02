# cardano-vesting

[![CI](https://github.com/walteru/cardano-vesting/actions/workflows/ci.yml/badge.svg)](https://github.com/walteru/cardano-vesting/actions/workflows/ci.yml)

**Demo:** https://vesting.sincrodev.com (Preprod; necesitás Lace en Preprod con tADA y colateral) · **Probado en Preprod:** [transacciones](#probado-en-preprod)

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
npm test                                 # 18 tests off-chain
npm run dev
```

Para usar la UI: instalá Lace o Eternl, cambiala a **Preprod**, cargá tADA del
[faucet](https://docs.cardano.org/cardano-testnets/tools/faucet) y configurá
colateral (5 ADA) en la wallet.

## Tests

| Capa | Qué se prueba |
|---|---|
| Aiken | dueño antes del plazo ✔ · beneficiario después ✔ · beneficiario antes ✘ · justo en el plazo ✘ · sin rango de validez ✘ · tercero ✘ · sin datum ✘ · property: cualquier rango posterior ✔ (100 casos) |
| TypeScript (vesting) | elección de colateral · datum CBOR ida y vuelta · tx de lock · unlock dueño / beneficiario (el script se **evalúa** localmente) · guardas off-chain · el script rechaza al beneficiario sin rango y a un tercero aunque se salteen las guardas |
| TypeScript (Koios) | mapeo de la respuesta a UTxO de Mesh · dirección sin UTxOs · error HTTP, sin red o respuesta inválida lanzan `ChainReadError` · lectura del datum bloqueado · el error se propaga en vez de mostrarse como "sin fondos" |

## Probado en Preprod

Flujo completo con dos cuentas de Lace (A = dueño, B = beneficiario), 2 de diciembre de 2026:

| # | Qué | Quién | Transacción |
|---|---|---|---|
| 1 | Bloquea 5 tADA, plazo 00:28 (ART) | A | [`605627a4…`](https://preprod.cardanoscan.io/transaction/605627a4770801a4bd4be81a6470bd7700ac38aa8078cb19f84a59924da7324a) |
| 2 | Retira **después** del plazo (validez desde 00:33) | B | [`2618c02d…`](https://preprod.cardanoscan.io/transaction/2618c02ddddca67450419ba0e1c067d615aa0f1bd2807a4b3237c7f625c7cdd6) |
| 3 | Bloquea 5 tADA, plazo 01:15 | A | [`95a28485…`](https://preprod.cardanoscan.io/transaction/95a28485466d9ed4c378e090679f75fb67f57e8542a7f6127848b86e4c0b0846) |
| 4 | B **no puede** retirar antes del plazo: botón deshabilitado | B | [captura](docs/preprod/beneficiario-antes-del-plazo.png) |
| 5 | Retira **antes** del plazo (00:45) | A | [`7ec82f07…`](https://preprod.cardanoscan.io/transaction/7ec82f07aacd46439c2567813e603c93fbca449ed1e14dcb2c6ab368a2d42d62) |

- Script: `32c4687f538fd4e81211c3132b95a7279ddbdf66b55c6edfb19d09a6` (mismo hash que `plutus.json`).
- En los retiros el colateral no se cobró: el validador aprobó en la red.
- Costo de ejecución: beneficiario 44.520 mem / 15,3 M CPU; dueño 22.156 mem / 6,9 M CPU (cortocircuito del `or`).
- Que el contrato rechace al beneficiario antes del plazo **aunque se saltee la UI** está cubierto por tests (Aiken y TypeScript).

## Licencia

[MIT](LICENSE).

## Developer Experience

Ver [FRICCION.md](FRICCION.md): lo que fue fácil y lo que costó.
