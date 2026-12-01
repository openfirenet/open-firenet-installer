#!/usr/bin/env bash
# Fails if the portable C code of the TLS library (ring) in a Linux binary uses AVX registers (issue #163).
# That code runs on every CPU, unlike ring's assembly, which picks its AVX paths at run time; a compiler that targets a
# newer CPU by default (GCC 15 of Ubuntu 26.04 did) makes the binary crash with "Illegal instruction" on CPUs without AVX2.
set -euo pipefail
BIN="$1"
BAD=$(objdump -d --no-show-raw-insn "$BIN" | awk '
  /^[0-9a-f]+ <ring_core_[^>]*>:$/ { f = $2; p = (f !~ /avx|vaes|adx|bmi/); next }
  /^[0-9a-f]+ <.*>:$/ { p = 0 }
  p && /%ymm/ { print f }' | sort -u)
if [ -n "$BAD" ]; then
  echo "::error::AVX instructions in ring's portable code, the binary would crash on older CPUs:"
  echo "$BAD"
  exit 1
fi
echo "No AVX in ring's portable code"
