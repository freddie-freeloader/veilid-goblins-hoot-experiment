#!/bin/sh
# Install the host toolchain that compiles Goblins to Wasm.
# Guile 3.0.9 (Ubuntu 24.04) cannot build Hoot 0.8: the compiler
# extension needs `primcall-raw-representations`, added in Guile 3.0.10.
# Goblins 0.18.0's makefile calls `guild compile-wasm`, which is Hoot 0.8.
set -eu

HOOT_VERSION=0.8.0
HOOT_SHA256=e9822521234b93ec54584b0a1ed57f0aff88c2881c3f2414562b2e0305e6946b
GUILE_VERSION=3.0.10
GUILE_SHA256=bd7168517fd526333446d4f7ab816527925634094fbd37322e17e2b8d8e76388

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "missing command: $1" >&2
    exit 1
  fi
}

need curl
need sha256sum
need make
need gcc

guile_ok() {
  command -v guile >/dev/null 2>&1 || return 1
  guile -c '(exit (if (string>=? (version) "3.0.10") 0 1))'
}

if ! guile_ok; then
  echo "building Guile ${GUILE_VERSION}"
  tmp=$(mktemp -d)
  curl -fsSL "https://ftp.gnu.org/gnu/guile/guile-${GUILE_VERSION}.tar.xz" -o "$tmp/guile.tar.xz"
  echo "${GUILE_SHA256}  $tmp/guile.tar.xz" | sha256sum -c -
  tar -C "$tmp" -xf "$tmp/guile.tar.xz"
  (
    cd "$tmp/guile-${GUILE_VERSION}"
    ./configure --prefix=/usr/local --disable-static
    make -j"$(nproc)"
    sudo make install
  )
  if ! grep -Rqs "^/usr/local/lib$" /etc/ld.so.conf /etc/ld.so.conf.d 2>/dev/null; then
    echo /usr/local/lib | sudo tee /etc/ld.so.conf.d/usr-local.conf >/dev/null
  fi
  sudo ldconfig
  sudo ln -sfn guile /usr/local/bin/guile-3.0
  sudo ln -sfn guild /usr/local/bin/guild-3.0
  if ! guile_ok; then
    echo "Guile ${GUILE_VERSION} installed, but \`guile\` is still older. Check ldconfig." >&2
    exit 1
  fi
fi

# Hoot's configure searches for the versioned program name.
if ! guile-3.0 -c '(exit (if (string>=? (version) "3.0.10") 0 1))' >/dev/null 2>&1; then
  sudo ln -sfn "$(command -v guile)" /usr/local/bin/guile-3.0
  sudo ln -sfn "$(command -v guild)" /usr/local/bin/guild-3.0
fi

if ! guile -c '(use-modules (hoot compile))' >/dev/null 2>&1; then
  echo "building Hoot ${HOOT_VERSION}"
  tmp=$(mktemp -d)
  curl -fsSL "https://files.spritely.institute/releases/guile-hoot/guile-hoot-${HOOT_VERSION}.tar.gz" -o "$tmp/hoot.tar.gz"
  echo "${HOOT_SHA256}  $tmp/hoot.tar.gz" | sha256sum -c -
  tar -C "$tmp" -xf "$tmp/hoot.tar.gz"
  (
    cd "$tmp/guile-hoot-${HOOT_VERSION}"
    ./configure --prefix=/usr/local
    make -j"$(nproc)"
    sudo make install
  )
fi

echo "guile $(guile --version | head -n 1)"
echo "guild compile-wasm is $(command -v guild)"
