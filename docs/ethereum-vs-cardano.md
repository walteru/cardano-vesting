# De Ethereum a Cardano

Vengo de construir una dApp en Ethereum (Solidity, Truffle + Ganache, testnet).
Esta nota compara aquella arquitectura con la de este proyecto: qué piezas
cumplen el mismo rol y dónde cambia la forma de pensar.

## Las mismas piezas

| Rol | Ethereum (mi dApp) | Cardano (este proyecto) |
|---|---|---|
| Lenguaje del contrato | Solidity (`.sol`) | Aiken (`.ak`) |
| Compilador / framework | Truffle (`truffle compile`) | `aiken build` |
| Artefacto que lee la app | `build/contracts/X.json` (ABI + bytecode) | `plutus.json` (blueprint CIP-57) |
| Cadena local | Ganache | Yaci DevKit, o evaluación local del script con Mesh |
| Testnet | Ropsten, Rinkeby, Goerli o Sepolia | Preprod / Preview |
| Librería de la app | web3.js / ethers.js | Mesh SDK |
| Wallet del navegador | MetaMask (EIP-1193) | Lace / Eternl (CIP-30) |
| Acceso a la red | RPC: Infura / Alchemy / Ganache `localhost:7545` | Koios / Blockfrost |
| Tests | `truffle test` (Mocha/Chai) | `aiken check` + Vitest |

Hoy Truffle y Ganache están discontinuados (2023); en Ethereum se usa Hardhat o Foundry.

## Lo que cambia

| | Ethereum | Cardano |
|---|---|---|
| Modelo | Cuentas con saldo; el contrato tiene storage propio | UTxO: "billetes" con datos pegados (datum) |
| Deploy | Hay que desplegar el contrato; te da una dirección | No hay deploy: la dirección es el hash del script |
| Rol del contrato | Ejecuta lógica y **mueve** fondos | Solo **aprueba o rechaza** una tx que arma la app |
| Estado | Variables de storage que se modifican | Se consume una UTxO y se crean otras con nuevo datum |
| Tiempo | `block.timestamp` | Rango de validez de la tx (`validity_range`) |
| Quién firmó | `msg.sender` | `extra_signatories` (hay que declararlo: `requiredSignerHash`) |
| Si falla | Falla en la cadena y se paga el gas | Se evalúa antes de enviar; en la red solo se pierde el colateral |
| Costo | Gas variable según la congestión | Comisión que se conoce antes de firmar |
| Concurrencia | Muchas txs llaman al mismo contrato | Cada UTxO se gasta una sola vez: diseñar para no competir por la misma |

## El mismo vesting, en los dos mundos

**Solidity** (ilustrativo): el contrato guarda el estado y hace la transferencia.

```solidity
contract Vesting {
    address public owner;
    address payable public beneficiary;
    uint256 public unlockTime;

    constructor(address payable _beneficiary, uint256 _unlockTime) payable {
        owner = msg.sender;
        beneficiary = _beneficiary;
        unlockTime = _unlockTime;
    }

    function withdraw() external {
        require(
            msg.sender == owner ||
            (msg.sender == beneficiary && block.timestamp >= unlockTime),
            "no autorizado"
        );
        payable(msg.sender).transfer(address(this).balance);
    }
}
```

**Aiken** (`onchain/validators/vesting.ak`): el estado viaja en el datum de cada
UTxO y el validador solo responde `True` o `False`. La transferencia la arma la
app (`buildUnlockTx` en `app/src/lib/vesting.ts`).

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

Diferencias concretas:

- En Solidity hay **un contrato por vesting** (deploy con `constructor`). En Aiken
  hay **un único script** y cada vesting es una UTxO más en su dirección.
- `msg.sender` es implícito; en Cardano la firma tiene que estar declarada en la
  tx para que el script la vea.
- `block.timestamp >= unlockTime` pasa a ser "el rango de validez empieza después
  de `lock_until`", y el nodo rechaza txs con rango en el futuro.
- Si el retiro no cumple las reglas, Mesh lo detecta **antes** de firmar.
