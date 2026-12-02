# Registro de fricción (Developer Experience)

Notas tomadas mientras construía el proyecto, con la idea de llevar este hábito
al hackatón (donde se pide justamente contar qué fue fácil y qué costó).

## Fácil

- **Instalar Aiken por npm** (`@aiken-lang/aiken`): sin Rust ni instaladores; el
  binario queda versionado en el proyecto.
- **`aiken new` + `aiken check`**: el scaffold trae todos los handlers de Plutus V3
  con `todo`, y los tests viven en el mismo archivo que el validador.
- **Mensajes de error de Aiken**: claros y con sugerencia (ej. `generic_in_abi`).
- **Tests `fail`** y **property-based** (`via fuzzer`) integrados; muestran el costo
  en CPU/memoria de cada test.
- **`plutus.json` (CIP-57)** como contrato entre on-chain y off-chain: se importa
  directo en TypeScript.
- **Mesh evalúa el script localmente** (Scalus) al hacer `complete()`: un rechazo
  del contrato aparece como error antes de firmar, y permite tests e2e sin red.
- **Koios público** funciona sin API key para preprod.

## Fricción

| # | Dónde | Qué pasó | Cómo lo resolví |
|---|---|---|---|
| 1 | Aiken | `aiken new` sugiere actualizar stdlib, pero no dice a qué versión; stdlib v4 renombró `Value` → `Assets` (breaking) y muchos ejemplos online usan v2/v3. | Leer el changelog del release en GitHub. |
| 2 | Aiken | `aiken/fuzz` no está en stdlib: hay que agregar la dependencia `aiken-lang/fuzz` a mano en `aiken.toml`. | Buscar el repo y su último tag. |
| 3 | Aiken | Un fuzzer sin anotación de tipo falla con `generic_in_abi` ("unbound generic at boundary"). | Anotar `-> Fuzzer<Int>`. |
| 4 | Aiken | `use` debe ir arriba de todo; un `use` a mitad de archivo da error de parseo. | Mover imports. |
| 5 | Aiken | La semántica de `interval.is_entirely_after(after(10), 10) == False` (límite inclusivo) es sutil y es justo el caso borde de un vesting. | Test explícito `justo_en_el_plazo`. |
| 6 | Mesh | `MeshTxBuilder` está **deprecado** en 1.9 a favor de un `TxBuilder` nuevo (API por "parts": `spend.plutus`, `output`, `validity`…), pero casi toda la documentación y los ejemplos usan el viejo. | Usar `MeshTxBuilder`; pendiente aprender `TxBuilder`. |
| 7 | Mesh | `OfflineFetcher` no es asignable a `IFetcher` en TypeScript (propiedad `network` privada) aunque en runtime funciona. | `as unknown as IFetcher`. |
| 8 | Mesh | `OfflineFetcher.addUTxOs([])` lanza error en vez de no hacer nada. | Chequear vacío antes. |
| 9 | Mesh | `KoiosProvider` exige un `token` en la firma de tipos aunque el tier público no lo necesita. | Pasar `undefined` con cast. |
| 10 | Mesh / Vite | Hace falta `vite-plugin-node-polyfills` (Buffer, crypto…) y el bundle pesa ~1,8 MB gzip (Scalus + cardano-sdk). | Plugin; pendiente code-splitting. |
| 11 | Cardano | Conceptos nuevos viniendo de web2: UTxO vs cuentas, datum/redeemer, colateral, `requiredSignerHash` (el script no ve la firma si no se declara), tiempo vía slots y rango de validez. | Este proyecto los cubre todos. |
| 12 | Wallets | Para probar en testnet hacen falta wallet en Preprod + faucet (con captcha) + colateral configurado: 3 pasos manuales antes del primer "hola mundo". | — |
| 13 | Mesh | `KoiosProvider.fetchAddressUTxOs` atrapa cualquier error y devuelve `[]`: un fallo de red se veía en la UI como "No hay fondos". Lo detectó una revisión de testing. | Fetcher propio (`lib/koios.ts`) que lanza `ChainReadError`; la UI muestra el error y "Reintentar". |
| 14 | Red / CORS | Desde el navegador de la VDI, Koios fallaba por CORS (`MissingAllowOriginHeader`) aunque `curl` recibía el header: algo en la red lo quita. Combinado con #13, la app parecía andar. | Proxy de Vite `/koios` → Koios: same-origin, sin depender de CORS. |
| 15 | Lace | Tras cambiar de cuenta y volver a autorizar la dApp, `getCollateral()` (CIP-30) devolvió `[]` para la cuenta A aunque su UTxO de colateral seguía en la cadena. Además, la pantalla de colateral se quedó con el spinner aunque la tx ya estaba confirmada. | Si la wallet no informa colateral, la app elige una UTxO propia solo-ADA ≥ 5 ADA (`pickCollateral`). |
| 16 | Lace | La dApp queda autorizada para una cuenta: cambiar de cuenta en Lace no cambia la cuenta conectada. Hay que quitar la dApp de "DApps Autorizadas" y reconectar. | Documentado; pendiente escuchar el cambio de cuenta. |

## Pendiente antes del hackatón

- [x] Probar lock/unlock end-to-end en Preprod con Lace (ver README).
- [ ] Reescribir `vesting.ts` con el `TxBuilder` nuevo de Mesh.
- [ ] Probar Lucid Evolution como alternativa a Mesh.
- [ ] Minting policy (tokens/NFT) en Aiken.
