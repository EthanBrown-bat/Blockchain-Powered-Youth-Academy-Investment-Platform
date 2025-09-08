;; Payout Contract
;; Distributes returns based on milestones in TalentInvest

(define-constant ERR-UNAUTHORIZED (err u6000))
(define-constant ERR-NO-MILESTONE (err u6001))
(define-constant ERR-INVALID-CLAIM (err u6002))
(define-constant ERR-POOL-UNLOCKED (err u6003))
(define-constant ERR-INSUFFICIENT-FUNDS (err u6004))
(define-constant ERR-INVALID-RECIPIENT (err u6005))
(define-constant ERR-CLAIMED-ALREADY (err u6006))
(define-constant ERR-INVALID-PERCENTAGE (err u6007))
(define-constant ERR-ORACLE-ONLY (err u6008))
(define-constant ERR-POOL-NOT-FOUND (err u6009))

;; Data Maps for Payouts
(define-map payouts 
    { pool-id: uint } 
    {
        total-returns: uint,
        distributed: bool,
        claim-deadline: uint,
        oracle-verified: bool,
        created-at: uint
    }
)

(define-map claims 
    { pool-id: uint, investor: principal }
    {
        claimed-amount: uint,
        claimed-at: uint,
        percentage: uint
    }
)

(define-map revenue-distributions 
    { pool-id: uint, recipient: principal }
    {
        share: uint,
        received: uint,
        last-payout: uint
    }
)

;; Vars
(define-data-var oracle principal SP000000000000000000002Q6VF78) ;; Dummy oracle address
(define-data-var admin principal tx-sender)
(define-data-var total-held uint u0)

;; Events
(define-public (emit-payout-event (pool-id uint) (investor principal) (amount uint))
    (print { event: "payout", pool-id: pool-id, investor: investor, amount: amount })
    (ok true)
)

;; Public Functions
(define-public (distribute-payout (pool-id uint) (total-returns uint) (is-academy bool))
    (let ((caller tx-sender))
        (asserts! (or (is-eq caller (var-get oracle)) (is-eq caller (var-get admin))) ERR-ORACLE-ONLY)
        (asserts! (> total-returns u0) ERR-INVALID-CLAIM)
        (if is-academy
            (let ((pool (contract-call? .investment get-academy-pool pool-id)))
                (asserts! (and (is-some pool) (get locked (unwrap-panic pool))) ERR-POOL-UNLOCKED)
            )
            (let ((pool (contract-call? .investment get-player-pool pool-id)))
                (asserts! (and (is-some pool) (get locked (unwrap-panic pool))) ERR-POOL-UNLOCKED)
            )
        )
        (map-set payouts 
            { pool-id: pool-id }
            {
                total-returns: total-returns,
                distributed: false,
                claim-deadline: (+ block-height u100),
                oracle-verified: true,
                created-at: block-height
            }
        )
        (var-set total-held (+ (var-get total-held) total-returns))
        (try! (stx-transfer? total-returns tx-sender (as-contract tx-sender)))
        (ok total-returns)
    )
)

(define-public (claim-investor-share (pool-id uint) (is-academy bool))
    (let ((caller tx-sender)
          (payout (map-get? payouts { pool-id: pool-id }))
          (stake (contract-call? .investment get-investor-stake pool-id caller)))
        (asserts! (is-some payout) ERR-NO-MILESTONE)
        (let ((current-payout (unwrap-panic payout)))
            (asserts! (get oracle-verified current-payout) ERR-NO-MILESTONE)
            (asserts! (not (get distributed current-payout)) ERR-INVALID-CLAIM)
            (asserts! (is-some stake) ERR-INVALID-CLAIM)
            (asserts! (<= block-height (get claim-deadline current-payout)) ERR-INVALID-CLAIM)
            (let* ((invested (get invested (unwrap-panic stake)))
                   (total-pooled (if is-academy 
                                     (get total-pooled (unwrap-panic (contract-call? .investment get-academy-pool pool-id)))
                                     (get total-pooled (unwrap-panic (contract-call? .investment get-player-pool pool-id)))
                                 ))
                   (percentage (/ (* invested u100) total-pooled))
                   (share-amount (/ (* (get total-returns current-payout) percentage) u100)))
                (asserts! (not (is-some (map-get? claims { pool-id: pool-id, investor: caller }))) ERR-CLAIMED-ALREADY)
                (asserts! (>= (var-get total-held) share-amount) ERR-INSUFFICIENT-FUNDS)
                (map-set claims 
                    { pool-id: pool-id, investor: caller }
                    { claimed-amount: share-amount, claimed-at: block-height, percentage: percentage }
                )
                (var-set total-held (- (var-get total-held) share-amount))
                (try! (as-contract (stx-transfer? share-amount (as-contract tx-sender) caller)))
                (try! (emit-payout-event pool-id caller share-amount))
                (ok share-amount)
            )
        )
    )
)

(define-public (set-revenue-share (pool-id uint) (recipient principal) (share-percent uint))
    (let ((caller tx-sender))
        (asserts! (is-eq caller (var-get admin)) ERR-UNAUTHORIZED)
        (asserts! (and (<= share-percent u20) (> share-percent u0)) ERR-INVALID-PERCENTAGE)
        (map-set revenue-distributions 
            { pool-id: pool-id, recipient: recipient }
            { share: share-percent, received: u0, last-payout: block-height }
        )
        (ok true)
    )
)

(define-public (payout-revenue-share (pool-id uint) (recipient principal))
    (let ((dist (map-get? revenue-distributions { pool-id: pool-id, recipient: recipient }))
          (payout (map-get? payouts { pool-id: pool-id })))
        (asserts! (and (is-some dist) (is-some payout)) ERR-POOL-NOT-FOUND)
        (let ((current-dist (unwrap-panic dist))
              (current-payout (unwrap-panic payout)))
            (asserts! (get oracle-verified current-payout) ERR-NO-MILESTONE)
            (let ((share-amount (/ (* (get total-returns current-payout) (get share current-dist)) u100)))
                (asserts! (>= (var-get total-held) share-amount) ERR-INSUFFICIENT-FUNDS)
                (var-set total-held (- (var-get total-held) share-amount))
                (map-set revenue-distributions 
                    { pool-id: pool-id, recipient: recipient }
                    (merge current-dist { received: (+ (get received current-dist) share-amount), last-payout: block-height })
                )
                (try! (as-contract (stx-transfer? share-amount (as-contract tx-sender) recipient)))
                (ok share-amount)
            )
        )
    )
)

(define-public (set-oracle (new-oracle principal))
    (asserts! (is-eq tx-sender (var-get admin)) ERR-UNAUTHORIZED)
    (var-set oracle new-oracle)
    (ok true)
)

(define-public (emergency-withdraw (amount uint))
    (let ((caller tx-sender)
          (balance (var-get total-held)))
        (asserts! (is-eq caller (var-get admin)) ERR-UNAUTHORIZED)
        (asserts! (>= balance amount) ERR-INSUFFICIENT-FUNDS)
        (var-set total-held (- balance amount))
        (try! (as-contract (stx-transfer? amount (as-contract tx-sender) caller)))
        (ok amount)
    )
)

(define-read-only (get-payout (pool-id uint))
    (map-get? payouts { pool-id: pool-id })
)

(define-read-only (get-claim (pool-id uint) (investor principal))
    (map-get? claims { pool-id: pool-id, investor: investor })
)

(define-read-only (get-revenue-share (pool-id uint) (recipient principal))
    (map-get? revenue-distributions { pool-id: pool-id, recipient: recipient })
)

(define-read-only (get-total-held)
    (var-get total-held)
)

(define-read-only (is-claimable (pool-id uint))
    (let ((payout (map-get? payouts { pool-id: pool-id })))
        (if (is-some payout)
            (and (get oracle-verified (unwrap-panic payout)) 
                 (not (get distributed (unwrap-panic payout))) 
                 (<= block-height (get claim-deadline (unwrap-panic payout))))
            false
        )
    )
)