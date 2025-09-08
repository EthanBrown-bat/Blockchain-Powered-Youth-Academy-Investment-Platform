;; Investment Contract
;; Handles token purchases and pooling for academies/players in TalentInvest

(define-constant ERR-UNAUTHORIZED (err u4000))
(define-constant ERR-INVALID-AMOUNT (err u4001))
(define-constant ERR-ACAD-INACTIVE (err u4002))
(define-constant ERR-PLAYER-INVALID (err u4003))
(define-constant ERR-POOL-FULL (err u4004))
(define-constant ERR-INVALID-ID (err u4005))
(define-constant ERR-INSUFFICIENT-STX (err u4006))
(define-constant ERR-MIN-INV-NOT-MET (err u4007))
(define-constant ERR-INVESTOR-LIMIT (err u4008))
(define-constant ERR-WITHDRAW-UNLOCKED (err u4009))
(define-constant ERR-ACAD-NOT-FOUND (err u4010))

;; Data Maps for Investments
(define-map academy-pools 
    { academy-id: uint }
    {
        total-pooled: uint,
        target-funding: uint,
        min-investment: uint,
        max-investors: uint,
        investors: (list 200 { investor: principal, amount: uint }),
        active: bool,
        locked: bool,  ;; Prevents withdrawals after lock
        created-at: uint
    }
)

(define-map player-pools 
    { player-id: uint }
    {
        total-pooled: uint,
        target-funding: uint,
        min-investment: uint,
        max-investors: uint,
        investors: (list 100 { investor: principal, amount: uint }),
        academy-id: uint,
        active: bool,
        locked: bool,
        created-at: uint
    }
)

(define-map investor-stakes 
    { pool-id: uint, investor: principal }  ;; pool-id can be academy or player id
    {
        invested: uint,
        entry-time: uint,
        share-percentage: uint  ;; Calculated pro-rata
    }
)

;; Counters
(define-data-var next-pool-id uint u0)
(define-data-var contract-balance uint u0)  ;; Tracks STX held in contract

;; Events (for logging)
(define-public (emit-investment-event (pool-id uint) (investor principal) (amount uint))
    (print { event: "investment", pool-id: pool-id, investor: investor, amount: amount })
    (ok true)
)

;; Public Functions for Academy Investments
(define-public (create-academy-pool (target uint) (min-inv uint) (max-inv uint))
    (let ((caller tx-sender)
          (new-id (+ (var-get next-pool-id) u1)))
        (asserts! (> target u0) ERR-INVALID-AMOUNT)
        (asserts! (and (<= min-inv u1000) (> min-inv u0)) ERR-MIN-INV-NOT-MET)
        (asserts! (> max-inv u0) ERR-INVALID-ID)
        (map-set academy-pools 
            { academy-id: new-id }
            {
                total-pooled: u0,
                target-funding: target,
                min-investment: min-inv,
                max-investors: max-inv,
                investors: (list ),
                active: true,
                locked: false,
                created-at: block-height
            }
        )
        (var-set next-pool-id new-id)
        (ok new-id)
    )
)

(define-public (invest-in-academy (academy-id uint) (amount uint))
    (let ((caller tx-sender)
          (pool (map-get? academy-pools { academy-id: academy-id })))
        (asserts! (is-some pool) ERR-ACAD-NOT-FOUND)
        (let ((current-pool (unwrap-panic pool))
              (stx-sent tx-sender-stx-balance?))  ;; Simplified; in prod use contract-call for STX transfer
            (asserts! (get active current-pool) ERR-ACAD-INACTIVE)
            (asserts! (>= amount (get min-investment current-pool)) ERR-MIN-INV-NOT-MET)
            (asserts! (<= amount u10000) ERR-INVALID-AMOUNT)  ;; Cap per investment
            (let ((new-pooled (+ (get total-pooled current-pool) amount))
                  (current-investors (get investors current-pool))
                  (inv-count (len current-investors)))
                (asserts! (< inv-count (get max-investors current-pool)) ERR-POOL-FULL)
                (asserts! (<= new-pooled (get target-funding current-pool)) ERR-POOL-FULL)
                ;; Simulate STX transfer to contract (in Clarity, use (stx-transfer?))
                (asserts! (stx-transfer? amount tx-sender (as-contract tx-sender)) ERR-INSUFFICIENT-STX)
                (var-set contract-balance (+ (var-get contract-balance) amount))
                (let ((new-investors (unwrap! (as-max-len? (append current-investors { investor: caller, amount: amount }) u200) ERR-INVESTOR-LIMIT))
                      (stake-entry { invested: amount, entry-time: block-height, share-percentage: u0 }))  ;; Percentage calculated later
                    (map-set investor-stakes { pool-id: academy-id, investor: caller } stake-entry)
                    (map-set academy-pools 
                        { academy-id: academy-id }
                        (merge current-pool 
                            { 
                                total-pooled: new-pooled,
                                investors: new-investors
                            }
                        )
                    )
                    (try! (emit-investment-event academy-id caller amount))
                    (ok new-pooled)
                )
            )
        )
    )
)

;; Similar for Player Investments
(define-public (create-player-pool (player-id uint) (academy-id uint) (target uint) (min-inv uint) (max-inv uint))
    (let ((caller tx-sender))
        (asserts! (> target u0) ERR-INVALID-AMOUNT)
        (asserts! (and (<= min-inv u1000) (> min-inv u0)) ERR-MIN-INV-NOT-MET)
        (asserts! (> max-inv u0) ERR-INVALID-ID)
        (map-set player-pools 
            { player-id: player-id }
            {
                total-pooled: u0,
                target-funding: target,
                min-investment: min-inv,
                max-investors: max-inv,
                investors: (list ),
                academy-id: academy-id,
                active: true,
                locked: false,
                created-at: block-height
            }
        )
        (ok player-id)
    )
)

(define-public (invest-in-player (player-id uint) (amount uint))
    (let ((caller tx-sender)
          (pool (map-get? player-pools { player-id: player-id })))
        (asserts! (is-some pool) ERR-PLAYER-INVALID)
        (let ((current-pool (unwrap-panic pool)))
            (asserts! (get active current-pool) ERR-ACAD-INACTIVE)
            (asserts! (>= amount (get min-investment current-pool)) ERR-MIN-INV-NOT-MET)
            (asserts! (<= amount u5000) ERR-INVALID-AMOUNT)
            (let ((new-pooled (+ (get total-pooled current-pool) amount))
                  (current-investors (get investors current-pool))
                  (inv-count (len current-investors)))
                (asserts! (< inv-count (get max-investors current-pool)) ERR-POOL-FULL)
                (asserts! (<= new-pooled (get target-funding current-pool)) ERR-POOL-FULL)
                (asserts! (stx-transfer? amount tx-sender (as-contract tx-sender)) ERR-INSUFFICIENT-STX)
                (var-set contract-balance (+ (var-get contract-balance) amount))
                (let ((new-investors (unwrap! (as-max-len? (append current-investors { investor: caller, amount: amount }) u100) ERR-INVESTOR-LIMIT))
                      (stake-entry { invested: amount, entry-time: block-height, share-percentage: u0 }))
                    (map-set investor-stakes { pool-id: player-id, investor: caller } stake-entry)
                    (map-set player-pools 
                        { player-id: player-id }
                        (merge current-pool 
                            { 
                                total-pooled: new-pooled,
                                investors: new-investors
                            }
                        )
                    )
                    (try! (emit-investment-event player-id caller amount))
                    (ok new-pooled)
                )
            )
        )
    )
)

;; Lock Pool (called by academy after funding)
(define-public (lock-pool (pool-id uint) (is-academy bool))
    (let ((caller tx-sender))
        (if is-academy
            (let ((pool (map-get? academy-pools { academy-id: pool-id })))
                (asserts! (is-some pool) ERR-ACAD-NOT-FOUND)
                (asserts! (get active (unwrap-panic pool)) ERR-ACAD-INACTIVE)
                (map-set academy-pools { academy-id: pool-id } 
                    (merge (unwrap-panic pool) { locked: true })
                )
                (ok true)
            )
            (let ((pool (map-get? player-pools { player-id: pool-id })))
                (asserts! (is-some pool) ERR-PLAYER-INVALID)
                (asserts! (get active (unwrap-panic pool)) ERR-ACAD-INACTIVE)
                (map-set player-pools { player-id: pool-id } 
                    (merge (unwrap-panic pool) { locked: true })
                )
                (ok true)
            )
        )
    )
)

;; Withdraw for Academy/Player Owner (only after lock, for funding use)
(define-public (withdraw-funds (pool-id uint) (amount uint) (is-academy bool))
    (let ((caller tx-sender)
          (balance (var-get contract-balance)))
        (asserts! (>= balance amount) ERR-INSUFFICIENT-STX)
        (if is-academy
            (let ((pool (map-get? academy-pools { academy-id: pool-id })))
                (asserts! (and (is-some pool) (get locked (unwrap-panic pool))) ERR-WITHDRAW-UNLOCKED)
                (as-contract (stx-transfer? amount (as-contract tx-sender) caller))
                (var-set contract-balance (- balance amount))
                (ok amount)
            )
            (let ((pool (map-get? player-pools { player-id: pool-id })))
                (asserts! (and (is-some pool) (get locked (unwrap-panic pool))) ERR-WITHDRAW-UNLOCKED)
                (as-contract (stx-transfer? amount (as-contract tx-sender) caller))
                (var-set contract-balance (- balance amount))
                (ok amount)
            )
        )
    )
)

;; Calculate Share Percentage (read-only, for UI)
(define-read-only (calculate-share (pool-id uint) (investor principal) (is-academy bool))
    (let ((stake (map-get? investor-stakes { pool-id: pool-id, investor: investor })))
        (if (is-some stake)
            (let ((total-pooled (if is-academy 
                                    (get total-pooled (unwrap-panic (map-get? academy-pools { academy-id: pool-id })))
                                    (get total-pooled (unwrap-panic (map-get? player-pools { player-id: pool-id })))
                                ))
                  (invested (get invested (unwrap-panic stake))))
                (ok (/ (* invested u10000) total-pooled))  ;; Basis points for precision
            )
            (err u0)
        )
    )
)

;; Read-Only Functions
(define-read-only (get-academy-pool (academy-id uint))
    (map-get? academy-pools { academy-id: academy-id })
)

(define-read-only (get-player-pool (player-id uint))
    (map-get? player-pools { player-id: player-id })
)

(define-read-only (get-investor-stake (pool-id uint) (investor principal))
    (map-get? investor-stakes { pool-id: pool-id, investor: investor })
)

(define-read-only (get-contract-balance)
    (var-get contract-balance)
)

;; Emergency Pause (Admin only, for security)
(define-data-var admin principal tx-sender)

(define-public (pause-investments)
    (asserts! (is-eq tx-sender (var-get admin)) ERR-UNAUTHORIZED)
    ;; In full impl, set global pause flag
    (print { event: "pause", admin: tx-sender })
    (ok true)
)