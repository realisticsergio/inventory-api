# Movements are immutable and Stock is their sum

A Movement is never edited or deleted: a mistake is corrected by an opposite Movement. Stock is not stored on the Item but calculated from its Movements, so that the history always explains the current quantity and the two cannot disagree. A Write-off checks Stock and is recorded in one transaction that takes the write lock first, so that simultaneous Write-offs cannot make Stock negative.

## Considered Options

- **Editable Movements**: simpler corrections, but the record of who did what would no longer be reliable.
- **A Stock column on the Item**: faster to read, but a second source of truth that can drift from the history.

## Consequences

- A correction looks like an ordinary Receipt or Write-off; only its comment can say otherwise.
- Reading Stock gets slower as the history grows. If that becomes noticeable, a stored total may be added as a cache of the sum, not as a replacement for it.
- An Item with Movements cannot be deleted, and its Unit cannot change.
