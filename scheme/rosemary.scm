;;; Rosemary: a Hoot-compiled Goblins vat with one letterbox actor.
;;; The shareable address is an OCapN sturdyref on the veilid netlayer.

(use-modules (goblins)
             (goblins actor-lib methods)
             (goblins actor-lib on)
             ((goblins vat) #:select (spawn-fibrous-vow))
             (goblins ocapn captp)
             (goblins ocapn ids)
             ((goblins utils crypto)
              #:select (generate-key-pair
                        key-pair->public-key
                        captp-public-key->bytevector))
             (goblins utils js-data)
             (rosemary veilid-netlayer)
             (rnrs bytevectors)
             (hoot ffi)
             (fibers promises))

(define-foreign %log
  "rosemary" "log"
  (ref string) (ref string) -> none)

(define-foreign %on-letter
  "rosemary" "onLetter"
  (ref string) (ref string) -> none)

(define *mycapn* #f)
(define *box* #f)
(define *netlayer* #f)
(define *swiss* #f)

(define-actor (^letterbox bcom)
  (methods
   ((deliver from text)
    (%log "goblins" (format #f "letter from ~a" from))
    (%on-letter from text)
    "kept")
   ((ping) "pong")))

(define (require-ready)
  (unless (and *mycapn* *box* *netlayer* *swiss*)
    (error "rosemary vat is not ready"))
  (values *mycapn* *box* *netlayer* *swiss*))

(define (resolved value)
  (define-values (vow resolver)
    (spawn-promise-and-resolver))
  ($ resolver 'fulfill value)
  vow)

(define (current-address)
  (define-values (mycapn box netlayer swiss)
    (require-ready))
  (ocapn-id->string
   (make-ocapn-sturdyref ($ netlayer 'our-location) swiss)))

(define (setup)
  (%log "goblins" "spawning the letterbox vat")
  (let*-on ((public-key
             (spawn-fibrous-vow
              (lambda ()
                (captp-public-key->bytevector
                 (key-pair->public-key (generate-key-pair)))))))
    (define netlayer (spawn ^veilid-netlayer public-key))
    (define mycapn (spawn-mycapn netlayer))
    (define box (spawn ^letterbox))
    (set! *netlayer* netlayer)
    (set! *mycapn* mycapn)
    (set! *box* box)
    (let*-on ((sturdy ($ mycapn 'register box 'veilid)))
      (set! *swiss* (ocapn-sturdyref-swiss-num sturdy))
      (%log "goblins" "letterbox registered on the veilid netlayer")
      (ocapn-id->string sturdy))))

(define (send-letter sturdyref-text from text)
  (define-values (mycapn box netlayer swiss)
    (require-ready))
  (%log "goblins" "enlivening a sturdyref")
  (let*-on ((remote ($ mycapn 'enliven
                       (resolved (string->ocapn-id sturdyref-text))))
            (ack (<- remote 'deliver from text)))
    ack))

(define (local-ping)
  (define-values (mycapn box netlayer swiss)
    (require-ready))
  ($ box 'ping))

(define (ingest-bytes raw)
  (define-values (mycapn box netlayer swiss)
    (require-ready))
  (define bv
    (if (bytevector? raw)
        raw
        (uint8-array->bytevector raw)))
  ($ netlayer 'ingest bv)
  "ok")

(define (spawn-vat/js name)
  (spawn-vat #:name name))

(define (call-with-vat/js resolved rejected vat procedure)
  (call-with-async-result
   resolved rejected
   (lambda ()
     (call-with-vat vat (lambda () (call-external procedure))))))

(define (wrap-external procedure)
  (lambda args
    (apply call-external procedure args)))

(define (on/js vow fulfilled catch)
  (on vow (wrap-external fulfilled)
      #:catch (if catch
                  (wrap-external catch)
                  #f)))

(values spawn-vat/js
        call-with-vat/js
        on/js
        setup
        send-letter
        local-ping
        ingest-bytes
        current-address)
