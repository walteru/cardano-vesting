//// Vesting: fondos bloqueados en el contrato hasta una fecha límite.
////
//// - El dueño (owner) puede retirar en cualquier momento.
//// - El beneficiario puede retirar solo cuando la transacción es válida
////   enteramente DESPUÉS de `lock_until`.
////
//// El tiempo on-chain se expresa como POSIX en milisegundos y se prueba con el
//// rango de validez de la transacción (no existe "now" en Cardano).

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/fuzz
use aiken/interval
use cardano/transaction.{OutputReference, Transaction}

pub type VestingDatum {
  /// POSIX time en milisegundos.
  lock_until: Int,
  owner: VerificationKeyHash,
  beneficiary: VerificationKeyHash,
}

validator vesting {
  spend(
    datum: Option<VestingDatum>,
    _redeemer: Data,
    _own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    or {
      key_signed(self, d.owner),
      and {
        key_signed(self, d.beneficiary),
        interval.is_entirely_after(self.validity_range, d.lock_until),
      },
    }
  }

  else(_) {
    fail @"solo se admite el propósito spend"
  }
}

fn key_signed(tx: Transaction, key: VerificationKeyHash) -> Bool {
  list.has(tx.extra_signatories, key)
}

// ---------------------------------------------------------------- Tests ----

const owner_pkh: VerificationKeyHash =
  #"00000000000000000000000000000000000000000000000000000001"

const beneficiary_pkh: VerificationKeyHash =
  #"00000000000000000000000000000000000000000000000000000002"

const stranger_pkh: VerificationKeyHash =
  #"00000000000000000000000000000000000000000000000000000003"

const deadline: Int = 1_000_000

const ref =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }

fn datum() -> Option<VestingDatum> {
  Some(
    VestingDatum {
      lock_until: deadline,
      owner: owner_pkh,
      beneficiary: beneficiary_pkh,
    },
  )
}

fn tx(signers: List<VerificationKeyHash>, range) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    extra_signatories: signers,
    validity_range: range,
  }
}

test owner_puede_retirar_antes_del_plazo() {
  vesting.spend(datum(), Void, ref, tx([owner_pkh], interval.before(10)))
}

test beneficiario_puede_retirar_despues_del_plazo() {
  vesting.spend(
    datum(),
    Void,
    ref,
    tx([beneficiary_pkh], interval.after(deadline + 1)),
  )
}

test beneficiario_no_puede_retirar_antes_del_plazo() fail {
  vesting.spend(
    datum(),
    Void,
    ref,
    tx([beneficiary_pkh], interval.between(deadline - 10, deadline + 10)),
  )
}

test beneficiario_no_puede_retirar_justo_en_el_plazo() fail {
  vesting.spend(
    datum(),
    Void,
    ref,
    tx([beneficiary_pkh], interval.after(deadline)),
  )
}

test beneficiario_sin_rango_de_validez_falla() fail {
  vesting.spend(datum(), Void, ref, tx([beneficiary_pkh], interval.everything))
}

test tercero_no_puede_retirar() fail {
  vesting.spend(
    datum(),
    Void,
    ref,
    tx([stranger_pkh], interval.after(deadline + 1)),
  )
}

test sin_datum_falla() fail {
  vesting.spend(None, Void, ref, tx([owner_pkh], interval.everything))
}

/// Property test: el beneficiario siempre puede retirar si el rango de
/// validez empieza estrictamente después del plazo.
test prop_beneficiario_despues_del_plazo(offset via fuzz_offset()) {
  vesting.spend(
    datum(),
    Void,
    ref,
    tx([beneficiary_pkh], interval.after(deadline + 1 + offset)),
  )
}

fn fuzz_offset() -> Fuzzer<Int> {
  fuzz.int_between(0, 1_000_000_000)
}
