#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

run_fmt=0
run_nsh=1
for arg in "$@"; do
  case "$arg" in
    --all) run_fmt=1; run_nsh=1 ;;
    --rust-only) run_nsh=0 ;;
    --fmt) run_fmt=1 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s ==\n' "$*"; }

step "toolchain: $(rustc --version) / $(nsh --version)"

if [ "$run_fmt" = 1 ]; then
  step "cargo fmt --check"
  cargo fmt --all --check
  cargo fmt --manifest-path ext/oyasumi-native/Cargo.toml --check
  cargo fmt --manifest-path crates/nsh-overlay/Cargo.toml --check
fi

step "cargo check --workspace --all-targets"
cargo check --workspace --all-targets

step "cargo clippy --workspace --all-targets -D warnings"
cargo clippy --workspace --all-targets -- -D warnings

step "cargo clippy ext/oyasumi-native -D warnings"
cargo clippy --manifest-path ext/oyasumi-native/Cargo.toml --all-targets -- -D warnings

step "cargo clippy crates/nsh-overlay -D warnings"
cargo clippy --manifest-path crates/nsh-overlay/Cargo.toml --all-targets -- -D warnings

step "cargo test --workspace"
cargo test --workspace

step "cargo test crates/nsh-overlay"
cargo test --manifest-path crates/nsh-overlay/Cargo.toml --lib

step "cargo test ext/oyasumi-native"
cargo test --manifest-path ext/oyasumi-native/Cargo.toml

step "python3 scripts/check_ui_hygiene.py"
python3 scripts/check_ui_hygiene.py

if [ "$run_nsh" = 1 ]; then
  step "nsh check ."
  nsh check .

  step "nsh build ."
  nsh build .

  step "nsh check crates/oyasumi-vr-overlay/ui"
  nsh check crates/oyasumi-vr-overlay/ui

  step "nsh build crates/oyasumi-vr-overlay/ui --out target/overlay-ui"
  nsh build crates/oyasumi-vr-overlay/ui --out target/overlay-ui

  step "nsh test crates/oyasumi-vr-overlay/ui"
  nsh test crates/oyasumi-vr-overlay/ui

  step "nsh test ."
  nsh test .
fi

step "all verification checks passed"
