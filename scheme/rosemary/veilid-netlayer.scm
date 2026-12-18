;;; A minimal OCapN netlayer that carries one Syrup/CapTP message per
;;; Veilid app-message.
;;;
;;; `spawn-mycapn` speaks real CapTP over the read-message / write-message
;;; port this actor provides. This is not Goblins' WebSocket netlayer, and
;;; it does not add that netlayer's separate designator challenge. The
;;; private-route blob in the OCapN URI is the capability to deliver bytes.
;;; CapTP still signs each session location with a per-session handoff key.
;;;
;;; Frame, big-endian lengths:
;;;   0..3    magic "RMV1"
;;;   4..35   raw Ed25519 public key (the OCapN designator)
;;;   36..51  session id chosen by the side that opened the session
;;;   52..53  UTF-8 length of the sender's route blob
;;;   54..    route blob (base64url text), then one Syrup message

(define-module (rosemary veilid-netlayer)
  #:use-module (ice-9 match)
  #:use-module (rnrs bytevectors)
  #:use-module (fibers)
  #:use-module (goblins)
  #:use-module (goblins actor-lib methods)
  #:use-module ((goblins vat) #:select (spawn-fibrous-vow))
  #:use-module (goblins ocapn ids)
  #:use-module (goblins utils hashmap)
  #:use-module (goblins utils base32)
  #:use-module ((goblins utils crypto) #:select (strong-random-bytes))
  #:use-module (goblins utils js-data)
  #:use-module (goblins contrib syrup)
  #:use-module (srfi srfi-9)
  #:use-module (hoot ffi)
  #:export (^veilid-netlayer))

(define-foreign %log
  "rosemary" "log"
  (ref string) (ref string) -> none)

(define-foreign %our-route
  "veilid" "ourRoute"
  -> (ref string))

(define-foreign %send
  "veilid" "send"
  (ref string) (ref extern) -> none)

(define magic #vu8(82 77 86 49)) ;; RMV1
(define key-length 32)
(define session-length 16)
(define fixed-length 54)

(define-record-type <session>
  (make-session id route queue established?)
  session?
  (id session-id)
  (route session-route set-session-route!)
  (queue session-queue set-session-queue!)
  (established? session-established? set-session-established?!))

(define (log-bridge text)
  (%log "bridge" text))

(define (blit source source-start target target-start length)
  (bytevector-copy! source source-start target target-start length))

(define (slice bv start end)
  (define out (make-bytevector (- end start)))
  (blit bv start out 0 (- end start))
  out)

(define (bytes-equal? left right)
  (and (= (bytevector-length left) (bytevector-length right))
       (let loop ((index 0))
         (or (= index (bytevector-length left))
             (and (= (bytevector-u8-ref left index)
                     (bytevector-u8-ref right index))
                  (loop (+ index 1)))))))

(define (hex-digit value)
  (string-ref "0123456789abcdef" (logand value 15)))

(define (session-key bv)
  (let loop ((index 0) (chars '()))
    (if (= index (bytevector-length bv))
        (list->string (reverse chars))
        (let ((byte (bytevector-u8-ref bv index)))
          (loop (+ index 1)
                (cons (hex-digit (logand byte 15))
                      (cons (hex-digit (ash byte -4)) chars)))))))

(define (u16-ref bv index)
  (+ (ash (bytevector-u8-ref bv index) 8)
     (bytevector-u8-ref bv (+ index 1))))

(define (frame-message public-key session-id route payload)
  (define route-bytes (string->utf8 route))
  (define route-length (bytevector-length route-bytes))
  (define payload-length (bytevector-length payload))
  (define out (make-bytevector (+ fixed-length route-length payload-length)))
  (blit magic 0 out 0 4)
  (blit public-key 0 out 4 key-length)
  (blit session-id 0 out 36 session-length)
  (bytevector-u8-set! out 52 (ash route-length -8))
  (bytevector-u8-set! out 53 (logand route-length #xff))
  (blit route-bytes 0 out 54 route-length)
  (blit payload 0 out (+ 54 route-length) payload-length)
  out)

(define (parse-frame bv)
  (and (bytevector? bv)
       (>= (bytevector-length bv) fixed-length)
       (bytes-equal? (slice bv 0 4) magic)
       (let* ((public-key (slice bv 4 36))
              (session-id (slice bv 36 52))
              (route-length (u16-ref bv 52))
              (route-end (+ 54 route-length)))
         (and (<= route-end (bytevector-length bv))
              (list public-key
                    session-id
                    (utf8->string (slice bv 54 route-end))
                    (slice bv route-end (bytevector-length bv)))))))

(define (enqueue! session item)
  (set-session-queue! session (append (session-queue session) (list item))))

(define (dequeue! session)
  (define item (car (session-queue session)))
  (set-session-queue! session (cdr (session-queue session)))
  item)

(define* (^veilid-netlayer bcom public-key)
  (define designator (base32-encode public-key #:pad? #f))
  (define sessions '())
  (define ios '())
  (define conn-establisher #f)
  (define pending '())

  (define (find-session id)
    (assoc-ref sessions (session-key id)))

  (define (remember! session)
    (set! sessions (acons (session-key (session-id session)) session sessions)))

  (define (our-location)
    (make-ocapn-peer 'veilid designator (hashmap ("route" (%our-route)))))

  (define (peer-route peer)
    (define hints (ocapn-peer-hints peer))
    (if (hashmap? hints)
        (hashmap-ref hints "route" #f)
        #f))

  (define (send-frame session payload)
    (define route (session-route session))
    (cond
     ((or (not (string? route)) (string=? route ""))
      (log-bridge "dropped an outbound CapTP frame; the peer route is empty"))
     (else
      (define ours (%our-route))
      (unless (and (string? ours) (not (string=? ours "")))
        (error "this peer has no Veilid route yet"))
      (define framed
        (frame-message public-key (session-id session) ours payload))
      (when (> (bytevector-length framed) 30000)
        (error "Veilid frame exceeds the app-message limit"))
      (%send route (bytevector->uint8-array framed))
      (log-bridge (format #f "sent ~a CapTP bytes on session ~a"
                          (bytevector-length payload)
                          (session-key (session-id session)))))))

  (define-actor (^veilid-io bcom session)
    (methods
     ((read-message unmarshallers)
      (spawn-fibrous-vow
       (lambda ()
         (let loop ()
           (cond
            ((null? (session-queue session))
             (sleep 0.02)
             (loop))
            (else
             (match (dequeue! session)
               ('halt the-eof-object)
               ((? bytevector? payload)
                (syrup-decode payload #:unmarshallers unmarshallers)))))))))
     ((write-message msg marshallers)
      (send-frame session (syrup-encode msg #:marshallers marshallers))
      *unspecified*)
     ((halt)
      (enqueue! session 'halt))))

  (define (io-for session)
    (define key (session-key (session-id session)))
    (or (assoc-ref ios key)
        (let ((io (spawn ^veilid-io session)))
          (set! ios (acons key io ios))
          io)))

  (define (open-session id route)
    (define session (make-session id route '() #f))
    (remember! session)
    session)

  (define (remote-peer public route)
    (make-ocapn-peer 'veilid
                     (base32-encode public #:pad? #f)
                     (hashmap ("route" route))))

  (define (hand-off io peer)
    (if conn-establisher
        (<-np conn-establisher io peer)
        (set! pending (cons (list io peer) pending))))

  (define (dispatch-frame bv)
    (match (parse-frame bv)
      (#f
       (log-bridge "dropped a frame that was not RMV1"))
      ((public session-id route payload)
       (define existing (find-session session-id))
       (cond
        (existing
         (unless (string=? route "")
           (set-session-route! existing route))
         (enqueue! existing payload))
        (else
         (define session (open-session session-id route))
         (define io (io-for session))
         (enqueue! session payload)
         (set-session-established?! session #t)
         (log-bridge (format #f "inbound CapTP session ~a"
                             (session-key session-id)))
         (hand-off io (remote-peer public route)))))))

  (define (drain-pending)
    (define waiting (reverse pending))
    (set! pending '())
    (for-each
     (match-lambda
       ((io peer)
        (<-np conn-establisher io peer)))
     waiting))

  (log-bridge (format #f "veilid netlayer designator ~a" designator))

  (methods
   ((netlayer-name) 'veilid)
   ((self-location? other)
    (same-peer-location? (our-location) other))
   ((our-location) (our-location))
   ((setup establisher)
    (set! conn-establisher establisher)
    (drain-pending)
    (log-bridge "CapTP connection establisher installed")
    *unspecified*)
   ((ingest bv)
    (dispatch-frame bv)
    *unspecified*)
   ((connect-to remote-peer)
    (unless (ocapn-peer? remote-peer)
      (error "connect-to expected an OCapN peer"))
    (unless (eq? (ocapn-peer-transport remote-peer) 'veilid)
      (error "mismatched netlayer" (ocapn-peer-transport remote-peer) 'veilid))
    (let ((route (peer-route remote-peer))
          (designator (ocapn-peer-designator remote-peer)))
      (unless (and (string? route) (not (string=? route "")))
        (error "veilid peer has no route hint"))
      (let* ((session-id (strong-random-bytes session-length))
             (session (open-session session-id route))
             (io (io-for session)))
        (set-session-established?! session #t)
        (unless conn-establisher
          (error "veilid netlayer has no CapTP establisher yet"))
        (log-bridge (format #f "connecting to ~a session ~a"
                            designator
                            (session-key session-id)))
        (<- conn-establisher io remote-peer))))
   ((halt) *unspecified*)))
