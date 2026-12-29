# TypeScript

- **Always use the `writing-clean-ts` skill** when writing any code in this project, unless explicitly instructed otherwise. Invoke it before writing or refactoring TS code.

# Verification

- A change is verified when `pnpm typecheck`, `pnpm lint` and `pnpm test:contract` all exit 0.

# Contracts

- `@beecode/msh-test-contractor` compares top-level scalars and scalar arrays only (nested objects and array items are skipped): a contract harness answers a flat summary when nested values must be pinned.
