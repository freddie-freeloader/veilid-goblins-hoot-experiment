#!/bin/sh
# Compile scheme/rosemary.scm with Hoot against the Goblins 0.18.0 sources.
# Writes web/public/rosemary.wasm plus Hoot's reflect.js and reflect.wasm.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
GOBLINS_VERSION=0.18.0
GOBLINS_SHA256=2ab81640e57d3e97e84a2d0a7310eb65dcf1475003f4f383a527e1ca5100453e
CACHE="${ROOT}/.cache/guile-goblins-${GOBLINS_VERSION}"

if ! guile -c '(use-modules (hoot compile))' >/dev/null 2>&1; then
  echo "Hoot is not installed. Run scripts/install-toolchain.sh first." >&2
  exit 1
fi

if [ ! -f "${CACHE}/goblins.scm" ]; then
  tmp=$(mktemp -d)
  curl -fsSL "https://files.spritely.institute/releases/guile-goblins/guile-goblins-${GOBLINS_VERSION}.tar.gz" -o "$tmp/goblins.tar.gz"
  echo "${GOBLINS_SHA256}  $tmp/goblins.tar.gz" | sha256sum -c -
  tar -C "$tmp" -xzf "$tmp/goblins.tar.gz"
  mkdir -p "${ROOT}/.cache"
  rm -rf "$CACHE"
  mv "$tmp/guile-goblins-${GOBLINS_VERSION}" "$CACHE"
fi

# Guile 3.0.10's (srfi srfi-1) loads its C primitives with load-extension.
# Hoot's (guile) shim does not provide that procedure. The rest of the
# file is Scheme. Drop the extension load and define the sixteen
# procedures that live only in libguile, as ordinary list copies.
COMPAT="${ROOT}/.cache/hoot-compat"
mkdir -p "${COMPAT}/srfi"
python3 - "${COMPAT}/srfi/srfi-1.scm" <<'PY'
import pathlib, sys
dest = pathlib.Path(sys.argv[1])
src = pathlib.Path("/usr/local/share/guile/3.0/srfi/srfi-1.scm").read_text()
needle = """;; Load the compiled primitives from the shared library.
;;
(load-extension (string-append "libguile-" (effective-version))
                "scm_init_srfi_1")
"""
if needle not in src:
    raise SystemExit("Guile srfi-1.scm has no load-extension block to replace")
extra = r"""
;; Procedures Guile implements in C. These return new lists. Callers use
;; the return value, which is what SRFI-1 requires of the bang variants.
(define (append-reverse rev-head tail)
  (let loop ((rev-head rev-head) (tail tail))
    (if (null? rev-head)
        tail
        (loop (cdr rev-head) (cons (car rev-head) tail)))))

(define (append-reverse! rev-head tail)
  (append-reverse rev-head tail))

(define (concatenate lists)
  (fold-right append '() lists))

(define (concatenate! lists)
  (concatenate lists))

(define (count pred clist1 . rest)
  (if (null? rest)
      (let loop ((lst clist1) (n 0))
        (if (null? lst)
            n
            (loop (cdr lst) (if (pred (car lst)) (+ n 1) n))))
      (let loop ((lists (cons clist1 rest)) (n 0))
        (if (any null? lists)
            n
            (loop (map cdr lists)
                  (if (apply pred (map car lists)) (+ n 1) n))))))

(define* (delete x lst #:optional (= equal?))
  (filter (lambda (y) (not (= x y))) lst))

(define* (delete! x lst #:optional (= equal?))
  (delete x lst =))

(define* (delete-duplicates lst #:optional (= equal?))
  (let loop ((lst lst) (kept '()))
    (cond
     ((null? lst) (reverse kept))
     ((= (car lst) (find (lambda (item) (= item (car lst))) kept)) kept)
      (loop (cdr lst) kept))
     (else (loop (cdr lst) (cons (car lst) kept))))))

(define* (delete-duplicates! lst #:optional (= equal?))
  (delete-duplicates lst =))

(define (length+ clist)
  (let loop ((hare clist) (tortoise clist) (n 0) (step? #f))
    (cond
     ((null? hare) n)
     ((not (pair? hare)) (error "length+ expects a list"))
     ((and step? (eq? hare tortoise)) #f)
     (else
      (loop (cdr hare)
            (if step? (cdr tortoise) tortoise)
            (+ n 1)
            (not step?))))))

(define (list-copy lst)
  (let loop ((lst lst))
    (if (pair? lst)
        (cons (car lst) (loop (cdr lst)))
        lst)))

(define (lset-difference! = list1 . rest)
  (apply lset-difference = list1 rest))

(define (partition pred lst)
  (let loop ((lst lst) (yes '()) (no '()))
    (cond
     ((null? lst) (values (reverse yes) (reverse no)))
     ((pred (car lst)) (loop (cdr lst) (cons (car lst) yes) no))
     (else (loop (cdr lst) yes (cons (car lst) no))))))

(define (partition! pred lst)
  (partition pred lst))

(define (remove pred lst)
  (filter (lambda (item) (not (pred item))) lst))

(define (remove! pred lst)
  (remove pred lst))
"""
# delete-duplicates above is wrong (find returns the element or #f, compared with =).
# Replace that definition with a correct one before writing.
extra = extra.replace(
"""(define* (delete-duplicates lst #:optional (= equal?))
  (let loop ((lst lst) (kept '()))
    (cond
     ((null? lst) (reverse kept))
     ((= (car lst) (find (lambda (item) (= item (car lst))) kept)) kept)
      (loop (cdr lst) kept))
     (else (loop (cdr lst) (cons (car lst) kept))))))
""",
"""(define* (delete-duplicates lst #:optional (= equal?))
  (let loop ((lst lst) (kept '()))
    (if (null? lst)
        (reverse kept)
        (loop (cdr lst)
              (if (member (car lst) kept =)
                  kept
                  (cons (car lst) kept))))))
""")
dest.write_text(src.replace(needle, ";; load-extension removed for Hoot.\n", 1) + extra)
PY

mkdir -p "${ROOT}/web/public"
cd "${ROOT}/web/public"
# Hoot 0.8's `guild compile-wasm --bundle` emits the Wasm module and
# copies reflect.js / reflect.wasm beside it. Goblins 0.18 calls that
# command; Hoot 0.9 renamed it to `hoot compile` and is not what this
# Goblins release was built against.
# HOOT_LOAD_PATH is searched before Guile's own modules.
HOOT_LOAD_PATH="${COMPAT}${HOOT_LOAD_PATH:+:}${HOOT_LOAD_PATH:-}" \
guild compile-wasm --bundle \
  -L "${ROOT}/scheme" \
  -L "${CACHE}" \
  -o "${ROOT}/web/public/rosemary.wasm" \
  "${ROOT}/scheme/rosemary.scm"

echo "wrote ${ROOT}/web/public/rosemary.wasm"
ls -lh "${ROOT}/web/public"
